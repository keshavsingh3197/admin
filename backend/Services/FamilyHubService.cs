using Admin.Api.Models;
using KeshavSingh.Security;
using MongoDB.Driver;

namespace Admin.Api.Services;

/// <summary>
/// Service managing family chores, groceries, calendar events, vault items, and emergency contacts
/// synchronized between KeshavMobileApp and Admin.
/// </summary>
public sealed class FamilyHubService
{
    private readonly IMongoCollection<FamilyTask> _tasks;
    private readonly IMongoCollection<FamilyEvent> _events;
    private readonly IMongoCollection<FamilyVaultItem> _vault;
    private readonly IMongoCollection<FamilyMemberProfile> _members;
    private readonly IMongoCollection<User> _users;
    private readonly GroupService _groups;
    private readonly AdminAuditService _audit;
    private readonly DataProtector _protector;
    private readonly ILogger<FamilyHubService> _logger;

    public FamilyHubService(
        MongoDbService db,
        GroupService groups,
        AdminAuditService audit,
        DataProtector protector,
        ILogger<FamilyHubService> logger)
    {
        _tasks = db.GetCollection<FamilyTask>("family_tasks");
        _events = db.GetCollection<FamilyEvent>("family_events");
        _vault = db.GetCollection<FamilyVaultItem>("family_vault");
        _members = db.GetCollection<FamilyMemberProfile>("family_members");
        _users = db.GetCollection<User>("users");
        _groups = groups;
        _audit = audit;
        _protector = protector;
        _logger = logger;
    }

    /// <summary>
    /// Resolves the family ID and family display name for a given user.
    /// Prefers the user's Family Circle group if one exists; otherwise defaults to a personal family hub.
    /// </summary>
    public async Task<(string familyId, string familyName)> ResolveFamilyScopeAsync(string userId)
    {
        var userGroups = await _groups.ListForUserAsync(userId);
        var familyGroup = userGroups.FirstOrDefault(g => g.IsFamilyCircle);

        if (familyGroup is not null)
        {
            return (familyGroup.Id, familyGroup.Name);
        }

        var user = await _users.Find(u => u.Id == userId).FirstOrDefaultAsync();
        var displayName = user?.DisplayName ?? "Keshav";
        return (userId, $"{displayName}'s Family Hub");
    }

    /// <summary>
    /// Retrieves the consolidated family hub state.
    /// </summary>
    public async Task<FamilyHubState> GetStateAsync(string userId)
    {
        var (familyId, familyName) = await ResolveFamilyScopeAsync(userId);

        var members = await _members.Find(m => m.FamilyId == familyId).ToListAsync();
        var tasks = await _tasks.Find(t => t.FamilyId == familyId).SortByDescending(t => t.UpdatedAt).ToListAsync();
        var events = await _events.Find(e => e.FamilyId == familyId).SortBy(e => e.Date).ToListAsync();
        var vault = await _vault.Find(v => v.FamilyId == familyId).SortByDescending(v => v.UpdatedAt).ToListAsync();
        // Vault secrets are encrypted at rest; the owning family's clients always receive plaintext.
        foreach (var item in vault)
        {
            item.SecretValue = RevealSecret(item.SecretValue);
        }

        // If no members are stored yet, seed the current user as the default primary member.
        // The id is deterministic so concurrent first loads converge on one document instead of
        // inserting duplicate primary members.
        if (members.Count == 0)
        {
            var user = await _users.Find(u => u.Id == userId).FirstOrDefaultAsync();
            var primaryMember = new FamilyMemberProfile
            {
                Id = $"m-{familyId}-{userId}",
                FamilyId = familyId,
                UserId = userId,
                Name = user?.DisplayName ?? "Family Admin",
                Relation = "Admin",
                Phone = user?.PhoneNumber ?? "",
                AvatarColor = "#4F46E5",
                Status = "Online",
                IsEmergencyContact = true,
                UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            };

            try
            {
                await _members.InsertOneAsync(primaryMember);
                members.Add(primaryMember);
            }
            catch (MongoWriteException ex) when (ex.WriteError?.Category == ServerErrorCategory.DuplicateKey)
            {
                // A concurrent request seeded it first; read back whatever is now stored.
                members = await _members.Find(m => m.FamilyId == familyId).ToListAsync();
            }
        }

        var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        return new FamilyHubState(familyId, familyName, members, tasks, events, vault, nowMs);
    }

    /// <summary>
    /// Performs a two-way synchronization of mobile state to MongoDB.
    /// Incoming items with non-empty IDs are upserted.
    /// </summary>
    public async Task<FamilyHubState> SyncAsync(string userId, FamilySyncRequest request)
    {
        var (familyId, _) = await ResolveFamilyScopeAsync(userId);
        var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        // Upsert tasks
        if (request.Tasks is { Count: > 0 })
        {
            foreach (var task in request.Tasks)
            {
                if (string.IsNullOrWhiteSpace(task.Id))
                    task.Id = $"t-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}-{Guid.NewGuid().ToString("N")[..6]}";

                task.FamilyId = familyId;
                task.CreatedByUserId ??= userId;
                if (task.UpdatedAt == 0) task.UpdatedAt = nowMs;
                if (task.CreatedAt == 0) task.CreatedAt = nowMs;

                await UpsertWithCollisionRetryAsync(
                    () => _tasks.ReplaceOneAsync(
                        t => t.Id == task.Id && t.FamilyId == familyId,
                        task,
                        new ReplaceOptions { IsUpsert = true }),
                    () => task.Id = FamilyScopedId(task.Id, familyId));
            }
        }

        // Upsert events
        if (request.Events is { Count: > 0 })
        {
            foreach (var evt in request.Events)
            {
                if (string.IsNullOrWhiteSpace(evt.Id))
                    evt.Id = $"e-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}-{Guid.NewGuid().ToString("N")[..6]}";

                evt.FamilyId = familyId;
                evt.CreatedByUserId ??= userId;
                if (evt.UpdatedAt == 0) evt.UpdatedAt = nowMs;
                if (evt.CreatedAt == 0) evt.CreatedAt = nowMs;

                await UpsertWithCollisionRetryAsync(
                    () => _events.ReplaceOneAsync(
                        e => e.Id == evt.Id && e.FamilyId == familyId,
                        evt,
                        new ReplaceOptions { IsUpsert = true }),
                    () => evt.Id = FamilyScopedId(evt.Id, familyId));
            }
        }

        // Upsert vault items
        if (request.VaultItems is { Count: > 0 })
        {
            foreach (var vaultItem in request.VaultItems)
            {
                if (string.IsNullOrWhiteSpace(vaultItem.Id))
                    vaultItem.Id = $"v-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}-{Guid.NewGuid().ToString("N")[..6]}";

                vaultItem.FamilyId = familyId;
                vaultItem.UpdatedByUserId = userId;
                if (vaultItem.UpdatedAt == 0) vaultItem.UpdatedAt = nowMs;
                vaultItem.SecretValue = ProtectSecret(vaultItem.SecretValue);

                await UpsertWithCollisionRetryAsync(
                    () => _vault.ReplaceOneAsync(
                        v => v.Id == vaultItem.Id && v.FamilyId == familyId,
                        vaultItem,
                        new ReplaceOptions { IsUpsert = true }),
                    () => vaultItem.Id = FamilyScopedId(vaultItem.Id, familyId));
            }
        }

        // Upsert family members
        if (request.Members is { Count: > 0 })
        {
            foreach (var member in request.Members)
            {
                if (string.IsNullOrWhiteSpace(member.Id))
                    member.Id = $"m-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}-{Guid.NewGuid().ToString("N")[..6]}";

                member.FamilyId = familyId;
                if (member.UpdatedAt == 0) member.UpdatedAt = nowMs;

                await UpsertWithCollisionRetryAsync(
                    () => _members.ReplaceOneAsync(
                        m => m.Id == member.Id && m.FamilyId == familyId,
                        member,
                        new ReplaceOptions { IsUpsert = true }),
                    () => member.Id = FamilyScopedId(member.Id, familyId));
            }
        }

        _logger.LogInformation("FamilyHub state synchronized for user {UserId}, family {FamilyId}", userId, familyId);
        return await GetStateAsync(userId);
    }

    /// <summary>
    /// Logs an SOS alert for auditing and emergency response.
    /// </summary>
    public async Task LogSosAlertAsync(string userId, FamilySosAlertRequest request)
    {
        var (familyId, familyName) = await ResolveFamilyScopeAsync(userId);
        var contactNames = request.EmergencyContactNames is not null
            ? string.Join(", ", request.EmergencyContactNames)
            : "None";

        var details = $"Family: {familyName} ({familyId}). Message: {request.Message}. Alerted: {contactNames}.";
        if (request.Latitude.HasValue && request.Longitude.HasValue)
        {
            details += $" Coords: {request.Latitude:F5},{request.Longitude:F5}";
        }

        // The details (message, contact names, coordinates) are personal data: they live only in the
        // access-controlled audit store, never in the application log.
        await _audit.RecordAsync("family.emergency_sos", target: familyId, details: details, success: true);
        _logger.LogWarning("SOS triggered by {UserId} for family {FamilyId}", userId, familyId);
    }

    /// <summary>
    /// Deletes a task by ID.
    /// </summary>
    public async Task<bool> DeleteTaskAsync(string userId, string taskId)
    {
        var (familyId, _) = await ResolveFamilyScopeAsync(userId);
        var res = await _tasks.DeleteOneAsync(t => t.Id == taskId && t.FamilyId == familyId);
        return res.DeletedCount > 0;
    }

    /// <summary>
    /// Deletes an event by ID.
    /// </summary>
    public async Task<bool> DeleteEventAsync(string userId, string eventId)
    {
        var (familyId, _) = await ResolveFamilyScopeAsync(userId);
        var res = await _events.DeleteOneAsync(e => e.Id == eventId && e.FamilyId == familyId);
        return res.DeletedCount > 0;
    }

    /// <summary>
    /// Deletes a vault item by ID.
    /// </summary>
    public async Task<bool> DeleteVaultItemAsync(string userId, string vaultId)
    {
        var (familyId, _) = await ResolveFamilyScopeAsync(userId);
        var res = await _vault.DeleteOneAsync(v => v.Id == vaultId && v.FamilyId == familyId);
        return res.DeletedCount > 0;
    }

    /// <summary>
    /// Deletes a family member by ID.
    /// </summary>
    public async Task<bool> DeleteMemberAsync(string userId, string memberId)
    {
        var (familyId, _) = await ResolveFamilyScopeAsync(userId);
        var res = await _members.DeleteOneAsync(m => m.Id == memberId && m.FamilyId == familyId);
        return res.DeletedCount > 0;
    }

    /// <summary>
    /// Deterministic replacement id for an item whose client id is already taken outside this family.
    /// Deterministic so that a client re-sending the same item on every sync converges on one document
    /// instead of creating a new copy each time.
    /// </summary>
    private static string FamilyScopedId(string originalId, string familyId) => $"{originalId}-{familyId}";

    /// <summary>
    /// Runs a family-scoped upsert. Ids are client-generated, so an id can already belong to another
    /// family's document (e.g. items first written under a personal scope before the user joined a Family
    /// Circle). The FamilyId filter then misses and the upsert's insert collides on <c>_id</c>; instead of
    /// aborting the whole sync, the item is re-keyed to a family-scoped id and upserted once more. The other
    /// family's document is never touched. If the fallback id collides too, the item is skipped.
    /// </summary>
    private async Task UpsertWithCollisionRetryAsync(Func<Task> upsert, Action reassignId)
    {
        try
        {
            await upsert();
            return;
        }
        catch (MongoWriteException ex) when (ex.WriteError?.Category == ServerErrorCategory.DuplicateKey)
        {
            _logger.LogWarning("FamilyHub sync item id collided with a record outside the caller's family; using a family-scoped id.");
        }

        reassignId();
        try
        {
            await upsert();
        }
        catch (MongoWriteException ex) when (ex.WriteError?.Category == ServerErrorCategory.DuplicateKey)
        {
            _logger.LogWarning("FamilyHub sync item skipped: its family-scoped id is also taken outside the caller's family.");
        }
    }

    private string ProtectSecret(string? plaintext) =>
        string.IsNullOrEmpty(plaintext) ? string.Empty : _protector.Encrypt(plaintext);

    /// <summary>
    /// Decrypts a stored vault secret. Rows written before encryption-at-rest hold plaintext, which does
    /// not decrypt; those are returned unchanged and become encrypted on their next sync.
    /// </summary>
    private string RevealSecret(string? stored)
    {
        if (string.IsNullOrEmpty(stored)) return string.Empty;
        try
        {
            return _protector.Decrypt(stored);
        }
        catch (Exception ex) when (ex is FormatException or System.Security.Cryptography.CryptographicException or ArgumentException)
        {
            return stored; // Legacy plaintext row.
        }
    }
}

