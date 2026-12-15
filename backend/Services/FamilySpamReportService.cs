using Admin.Api.Models;
using MongoDB.Driver;

namespace Admin.Api.Services;

/// <summary>
/// Family-scoped spam-number reports for FamSphere call screening. Every query is filtered by the
/// caller's family id (resolved server-side from the JWT user), so one family can never read or
/// change another family's reports.
/// </summary>
public sealed class FamilySpamReportService
{
    /// <summary>Allowlist shared with the mobile app's report sheet.</summary>
    public static readonly IReadOnlySet<string> Categories = new HashSet<string>(StringComparer.Ordinal)
    {
        "Scam / Fraud", "Telemarketer", "Loan / Credit", "Robocall", "Harassment", "Other",
    };

    public const int MaxNoteLength = 200;
    public const int MaxReportsPerFamily = 5000;
    private const int MaxConcurrencyRetries = 4;

    private readonly IMongoCollection<FamSpamReport> _reports;
    private readonly FamilyHubService _familyHub;
    private readonly ILogger<FamilySpamReportService> _logger;

    public FamilySpamReportService(MongoDbService mongo, FamilyHubService familyHub, ILogger<FamilySpamReportService> logger)
    {
        _reports = mongo.Database.Client.GetDatabase("FamSphereDb").GetCollection<FamSpamReport>("Fam_SpamReports");
        _familyHub = familyHub;
        _logger = logger;
    }

    public async Task EnsureIndexesAsync()
    {
        try
        {
            await _reports.Indexes.CreateOneAsync(new CreateIndexModel<FamSpamReport>(
                Builders<FamSpamReport>.IndexKeys.Ascending(r => r.FamilyId).Ascending(r => r.NumberKey),
                new CreateIndexOptions { Unique = true, Name = "family_number_unique" }));
            await _reports.Indexes.CreateOneAsync(new CreateIndexModel<FamSpamReport>(
                Builders<FamSpamReport>.IndexKeys.Ascending("reporters.userId"),
                new CreateIndexOptions { Name = "reporter_user" }));
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Index creation for Fam_SpamReports had a non-fatal issue.");
        }
    }

    // ── Validation (pure, unit-tested) ────────────────────────────────────────

    /// <summary>
    /// Accepts 3–20 digits with an optional leading "+", allowing spaces, dashes, dots and
    /// parentheses as separators. Anything else is rejected rather than stripped.
    /// </summary>
    public static bool TryNormalizePhone(string? input, out string phoneNumber, out string numberKey)
    {
        phoneNumber = string.Empty;
        numberKey = string.Empty;
        if (string.IsNullOrWhiteSpace(input) || input.Length > 32) return false;

        var trimmed = input.Trim();
        var plus = trimmed.StartsWith('+');
        var body = plus ? trimmed[1..] : trimmed;
        foreach (var c in body)
        {
            if (!char.IsAsciiDigit(c) && c is not (' ' or '-' or '.' or '(' or ')')) return false;
        }

        var digits = new string(body.Where(char.IsAsciiDigit).ToArray());
        if (digits.Length is < 3 or > 20) return false;

        phoneNumber = plus ? "+" + digits : digits;
        numberKey = digits.Length > 10 ? digits[^10..] : digits;
        return true;
    }

    /// <summary>Returns null when valid, otherwise a user-facing error.</summary>
    public static string? Validate(FamSpamReportRequest? request)
    {
        if (request is null) return "Request body is required.";
        if (!TryNormalizePhone(request.PhoneNumber, out _, out _)) return "Enter a phone number of 3 to 20 digits.";
        if (request.Category is null || !Categories.Contains(request.Category)) return "Unknown spam category.";
        if (request.Note is { Length: > MaxNoteLength }) return $"Note must be {MaxNoteLength} characters or fewer.";
        return null;
    }

    /// <summary>Maps a stored report to what <paramref name="userId"/> may see.</summary>
    public static FamSpamReportDto ToDto(FamSpamReport report, string userId)
    {
        var latest = report.Reporters.OrderByDescending(r => r.ReportedAt).FirstOrDefault();
        return new FamSpamReportDto(
            report.PhoneNumber,
            latest?.Category ?? "Other",
            latest?.Note,
            report.Reporters.Sum(r => r.Count),
            report.Reporters.Count,
            report.Reporters.Any(r => r.UserId == userId),
            report.LastReportedAt);
    }

    /// <summary>Adds or refreshes <paramref name="userId"/>'s entry in a report (mutates and returns it).</summary>
    public static FamSpamReport ApplyReport(FamSpamReport report, string userId, string category, string? note, DateTime now)
    {
        var mine = report.Reporters.FirstOrDefault(r => r.UserId == userId);
        if (mine is null)
        {
            report.Reporters.Add(new FamSpamReporter { UserId = userId, Category = category, Note = note, Count = 1, ReportedAt = now });
        }
        else
        {
            mine.Category = category;
            mine.Note = note ?? mine.Note;
            mine.Count = Math.Min(mine.Count + 1, 1000);
            mine.ReportedAt = now;
        }
        report.LastReportedAt = now;
        return report;
    }

    private static string? CleanNote(string? note)
    {
        if (string.IsNullOrWhiteSpace(note)) return null;
        // Drop control characters so a note can't break log lines or notification text on the phone.
        var cleaned = new string(note.Trim().Where(c => !char.IsControl(c)).ToArray());
        return cleaned.Length == 0 ? null : cleaned;
    }

    // ── Data access ───────────────────────────────────────────────────────────

    public async Task<IReadOnlyList<FamSpamReportDto>> ListAsync(string userId)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        var reports = await _reports.Find(r => r.FamilyId == familyId)
            .SortByDescending(r => r.LastReportedAt)
            .Limit(MaxReportsPerFamily)
            .ToListAsync();
        return reports.Select(r => ToDto(r, userId)).ToList();
    }

    /// <summary>Validated request in; the family's updated report out. Throws <see cref="InvalidOperationException"/> when the family is at its cap.</summary>
    public async Task<FamSpamReportDto> ReportAsync(string userId, FamSpamReportRequest request)
    {
        if (!TryNormalizePhone(request.PhoneNumber, out var phone, out var key))
            throw new ArgumentException("Invalid phone number.", nameof(request));
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        var note = CleanNote(request.Note);

        for (var attempt = 0; attempt < MaxConcurrencyRetries; attempt++)
        {
            var now = DateTime.UtcNow;
            var existing = await _reports.Find(r => r.FamilyId == familyId && r.NumberKey == key).FirstOrDefaultAsync();

            if (existing is null)
            {
                var count = await _reports.CountDocumentsAsync(r => r.FamilyId == familyId);
                if (count >= MaxReportsPerFamily)
                    throw new InvalidOperationException("Your family has reached the spam report limit. Remove old reports first.");

                var created = ApplyReport(new FamSpamReport { FamilyId = familyId, NumberKey = key, PhoneNumber = phone }, userId, request.Category, note, now);
                try
                {
                    await _reports.InsertOneAsync(created);
                    return ToDto(created, userId);
                }
                catch (MongoWriteException ex) when (ex.WriteError?.Category == ServerErrorCategory.DuplicateKey)
                {
                    continue; // another member reported it at the same moment; retry as an update
                }
            }

            var expectedVersion = existing.Version;
            ApplyReport(existing, userId, request.Category, note, now);
            existing.Version = expectedVersion + 1;
            var result = await _reports.ReplaceOneAsync(
                r => r.Id == existing.Id && r.FamilyId == familyId && r.Version == expectedVersion,
                existing);
            if (result.ModifiedCount == 1) return ToDto(existing, userId);
        }

        throw new InvalidOperationException("The report is being updated by someone else. Try again.");
    }

    /// <summary>
    /// Withdraws the caller's own report. Other members' reports stay; the document is removed
    /// once nobody reports the number any more. Returns false when the caller had no report.
    /// </summary>
    public async Task<bool> RemoveMyReportAsync(string userId, string phoneNumber)
    {
        if (!TryNormalizePhone(phoneNumber, out _, out var key)) return false;
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);

        var pulled = await _reports.UpdateOneAsync(
            r => r.FamilyId == familyId && r.NumberKey == key,
            Builders<FamSpamReport>.Update
                .PullFilter(r => r.Reporters, rep => rep.UserId == userId)
                .Inc(r => r.Version, 1));
        if (pulled.ModifiedCount == 0) return false;

        await _reports.DeleteOneAsync(r => r.FamilyId == familyId && r.NumberKey == key && r.Reporters.Count == 0);
        return true;
    }

    /// <summary>Removes every report contribution by a user (account / data deletion).</summary>
    public async Task DeleteUserContributionsAsync(string userId)
    {
        await _reports.UpdateManyAsync(
            Builders<FamSpamReport>.Filter.ElemMatch(r => r.Reporters, rep => rep.UserId == userId),
            Builders<FamSpamReport>.Update
                .PullFilter(r => r.Reporters, rep => rep.UserId == userId)
                .Inc(r => r.Version, 1));
        await _reports.DeleteManyAsync(r => r.Reporters.Count == 0);
    }
}
