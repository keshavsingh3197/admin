using Admin.Api.Models;
using MongoDB.Bson;
using MongoDB.Driver;
using System.Security.Cryptography;

namespace Admin.Api.Services;

/// <summary>
/// Short links: a random (or caller-chosen) code that 302s to a full target URL — see
/// <see cref="Controllers.ShortLinkRedirectController"/> for the public /s/{code} endpoint.
/// </summary>
public sealed class ShortLinkService
{
    // No 0/O/1/l/I — avoids characters that look alike when a code is read aloud or hand-typed.
    private const string CodeAlphabet = "23456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
    private const int CodeLength = 7;
    private const int MaxCodeGenerationAttempts = 5;

    private readonly IMongoCollection<ShortLink> _links;

    public ShortLinkService(MongoDbService db)
    {
        _links = db.GetCollection<ShortLink>("short_links");
    }

    public async Task EnsureIndexesAsync(CancellationToken ct = default)
    {
        await _links.Indexes.CreateOneAsync(new CreateIndexModel<ShortLink>(
            Builders<ShortLink>.IndexKeys.Ascending(x => x.Code),
            new CreateIndexOptions { Unique = true }),
            cancellationToken: ct);
    }

    public async Task<List<ShortLink>> GetAllAsync(CancellationToken ct = default) =>
        await _links.Find(_ => true).SortByDescending(x => x.CreatedAt).ToListAsync(ct);

    public async Task<ShortLink?> GetByIdAsync(string id, CancellationToken ct = default)
    {
        // A malformed id cannot match an ObjectId key; answering null (404) here keeps it from throwing
        // a FormatException (500) while the filter is serialized.
        if (!ObjectId.TryParse(id, out _)) return null;
        return await _links.Find(x => x.Id == id).FirstOrDefaultAsync(ct);
    }

    private async Task<ShortLink?> GetByCodeAsync(string code, CancellationToken ct = default) =>
        await _links.Find(x => x.Code == code).FirstOrDefaultAsync(ct);

    /// <summary>Only absolute http/https URLs are accepted — blocks javascript:/data: and similar
    /// schemes an open redirect could otherwise be abused with.</summary>
    public static bool IsValidTargetUrl(string url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var parsed)
        && (parsed.Scheme == Uri.UriSchemeHttp || parsed.Scheme == Uri.UriSchemeHttps);

    /// <exception cref="InvalidOperationException">The requested custom code is already taken, or no
    /// unique code could be generated.</exception>
    public async Task<ShortLink> CreateAsync(
        string targetUrl, string? customCode, DateTime? expiresAt, string? createdByUserId = null,
        CancellationToken ct = default)
    {
        var link = new ShortLink
        {
            TargetUrl = targetUrl,
            ExpiresAt = expiresAt,
            CreatedAt = DateTime.UtcNow,
            CreatedByUserId = createdByUserId,
        };

        if (!string.IsNullOrWhiteSpace(customCode))
        {
            link.Code = customCode;
            try
            {
                await _links.InsertOneAsync(link, cancellationToken: ct);
                return link;
            }
            catch (MongoWriteException e) when (e.WriteError?.Category == ServerErrorCategory.DuplicateKey)
            {
                throw new InvalidOperationException("That code is already taken.");
            }
        }

        for (var attempt = 0; attempt < MaxCodeGenerationAttempts; attempt++)
        {
            link.Code = GenerateCode();
            try
            {
                await _links.InsertOneAsync(link, cancellationToken: ct);
                return link;
            }
            catch (MongoWriteException e) when (e.WriteError?.Category == ServerErrorCategory.DuplicateKey)
            {
                // Collision on the unique index — vanishingly rare at this alphabet/length. Just retry.
            }
        }

        throw new InvalidOperationException("Could not generate a unique short code. Please try again.");
    }

    /// <summary>Repoints a link. Returns the link as it was <em>before</em> the change (so the caller
    /// can audit the old target), or null if no such link exists.</summary>
    public async Task<ShortLink?> UpdateAsync(string id, string targetUrl, DateTime? expiresAt, CancellationToken ct = default)
    {
        if (!ObjectId.TryParse(id, out _)) return null;
        var update = Builders<ShortLink>.Update
            .Set(x => x.TargetUrl, targetUrl)
            .Set(x => x.ExpiresAt, expiresAt);
        return await _links.FindOneAndUpdateAsync(x => x.Id == id, update,
            new FindOneAndUpdateOptions<ShortLink> { ReturnDocument = ReturnDocument.Before }, ct);
    }

    /// <summary>Deletes a link and returns what was deleted, or null if no such link exists.</summary>
    public async Task<ShortLink?> DeleteAsync(string id, CancellationToken ct = default)
    {
        if (!ObjectId.TryParse(id, out _)) return null;
        return await _links.FindOneAndDeleteAsync(x => x.Id == id, cancellationToken: ct);
    }

    /// <summary>Resolves a code to its target for the redirect and records the hit, or null if the code
    /// is unknown or has expired.</summary>
    public async Task<string?> ResolveAndRecordHitAsync(string code, CancellationToken ct = default)
    {
        var link = await GetByCodeAsync(code, ct);
        if (link is null) return null;
        if (link.ExpiresAt is { } expiry && expiry <= DateTime.UtcNow) return null;

        var update = Builders<ShortLink>.Update
            .Inc(x => x.Clicks, 1)
            .Set(x => x.LastAccessedAt, DateTime.UtcNow);
        await _links.UpdateOneAsync(x => x.Id == link.Id, update, cancellationToken: ct);
        return link.TargetUrl;
    }

    private static string GenerateCode()
    {
        Span<char> buffer = stackalloc char[CodeLength];
        for (var i = 0; i < CodeLength; i++)
            buffer[i] = CodeAlphabet[RandomNumberGenerator.GetInt32(CodeAlphabet.Length)];
        return new string(buffer);
    }
}
