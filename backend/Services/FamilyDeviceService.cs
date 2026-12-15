using Admin.Api.Models;
using KeshavSingh.Security;
using MongoDB.Driver;

namespace Admin.Api.Services;

/// <summary>
/// Service managing family mobile devices, real-time GPS tracking, lost mode controls,
/// QR pairing sessions, mobile users, contacts sync, calls, chat, and app versioning in a dedicated MongoDB database (FamSphereDb).
/// </summary>
public sealed class FamilyDeviceService
{
    private readonly IMongoDatabase _famDb;
    private readonly IMongoCollection<FamDevice> _devices;
    private readonly IMongoCollection<FamLocation> _locations;
    private readonly IMongoCollection<FamAuditLog> _auditLogs;
    private readonly IMongoCollection<FamQrSession> _qrSessions;
    private readonly IMongoCollection<User> _adminUsers; // Central user identity
    private readonly IMongoCollection<RefreshToken> _refreshTokens; // Central sessions, for revocation
    private readonly IMongoCollection<FamContact> _contacts;
    private readonly IMongoCollection<FamCallRecord> _calls;
    private readonly IMongoCollection<FamSmsRecord> _sms;
    private readonly IMongoCollection<FamChatMessage> _messages;
    private readonly IMongoCollection<FamAppVersionConfig> _appConfig;
    private readonly FamilyHubService _familyHub;
    private readonly FamilySpamReportService _spamReports;
    private readonly PasswordHasher _passwords;
    private readonly JwtService _jwt;
    private readonly ILogger<FamilyDeviceService> _logger;

    public FamilyDeviceService(
        MongoDbService mongo,
        FamilyHubService familyHub,
        FamilySpamReportService spamReports,
        PasswordHasher passwords,
        JwtService jwt,
        ILogger<FamilyDeviceService> logger)
    {
        // Dedicated MongoDB database "FamSphereDb" for all mobile application data
        _famDb = mongo.Database.Client.GetDatabase("FamSphereDb");

        // Generic prefixed collections: Fam_*
        _devices = _famDb.GetCollection<FamDevice>("Fam_Devices");
        _locations = _famDb.GetCollection<FamLocation>("Fam_Locations");
        _auditLogs = _famDb.GetCollection<FamAuditLog>("Fam_AuditLogs");
        _qrSessions = _famDb.GetCollection<FamQrSession>("Fam_QrSessions");
        _contacts = _famDb.GetCollection<FamContact>("Fam_Contacts");
        _calls = _famDb.GetCollection<FamCallRecord>("Fam_Calls");
        _sms = _famDb.GetCollection<FamSmsRecord>("Fam_Sms");
        _messages = _famDb.GetCollection<FamChatMessage>("Fam_Messages");
        _appConfig = _famDb.GetCollection<FamAppVersionConfig>("Fam_AppConfig");

        // Central users collection from AdminDb
        _adminUsers = mongo.Database.GetCollection<User>("users");
        _refreshTokens = mongo.Database.GetCollection<RefreshToken>("refresh_tokens");

        _familyHub = familyHub;
        _spamReports = spamReports;
        _passwords = passwords;
        _jwt = jwt;
        _logger = logger;

        // Ensure background indices
        _ = Task.Run(EnsureIndexesAsync);
    }

    private async Task EnsureIndexesAsync()
    {
        try
        {
            var deviceIndex = new CreateIndexModel<FamDevice>(
                Builders<FamDevice>.IndexKeys.Ascending(d => d.DeviceId),
                new CreateIndexOptions { Unique = true });
            await _devices.Indexes.CreateOneAsync(deviceIndex);

            var locationIndex = new CreateIndexModel<FamLocation>(
                Builders<FamLocation>.IndexKeys
                    .Ascending(l => l.DeviceId)
                    .Descending(l => l.RecordedAt));
            await _locations.Indexes.CreateOneAsync(locationIndex);

            var qrIndex = new CreateIndexModel<FamQrSession>(
                Builders<FamQrSession>.IndexKeys.Ascending(q => q.SessionCode),
                new CreateIndexOptions { Unique = true });
            await _qrSessions.Indexes.CreateOneAsync(qrIndex);

            var contactIndex = new CreateIndexModel<FamContact>(
                Builders<FamContact>.IndexKeys
                    .Ascending(c => c.FamilyId)
                    .Ascending(c => c.Name));
            await _contacts.Indexes.CreateOneAsync(contactIndex);

            var callIndex = new CreateIndexModel<FamCallRecord>(
                Builders<FamCallRecord>.IndexKeys
                    .Ascending(c => c.FamilyId)
                    .Descending(c => c.Timestamp));
            await _calls.Indexes.CreateOneAsync(callIndex);

            var msgIndex = new CreateIndexModel<FamChatMessage>(
                Builders<FamChatMessage>.IndexKeys
                    .Ascending(m => m.FamilyId)
                    .Descending(m => m.Timestamp));
            await _messages.Indexes.CreateOneAsync(msgIndex);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Index creation for FamSphereDb collections had non-fatal issue.");
        }
    }

    /// <summary>
    /// Registers or updates a mobile device's specifications and battery health.
    /// Returns null when the DeviceId is already enrolled to a different user outside the caller's family:
    /// a device never moves between families through this endpoint (that would hand its live location
    /// to whoever knows the id). Moving a device across families goes through QR pairing or an admin.
    /// </summary>
    public async Task<FamDevice?> RegisterOrUpdateDeviceAsync(string userId, FamDeviceRegisterRequest req)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);

        var existing = await _devices.Find(d => d.DeviceId == req.DeviceId).FirstOrDefaultAsync();
        var now = DateTime.UtcNow;

        if (existing is null)
        {
            var newDevice = new FamDevice
            {
                DeviceId = req.DeviceId,
                FamilyId = familyId,
                UserId = userId,
                DeviceName = req.DeviceName,
                Brand = req.Brand,
                Model = req.Model,
                OsName = req.OsName,
                OsVersion = req.OsVersion,
                AppVersion = req.AppVersion,
                BatteryLevel = req.BatteryLevel,
                IsCharging = req.IsCharging,
                RegisteredAt = now,
                LastActiveAt = now
            };

            await _devices.InsertOneAsync(newDevice);

            await LogSecurityEventAsync(
                familyId: familyId,
                userId: userId,
                deviceId: req.DeviceId,
                eventType: "DeviceRegistered",
                severity: "Info",
                details: $"New device registered: {req.Brand} {req.Model} ({req.OsName} {req.OsVersion})");

            return newDevice;
        }

        // Same user (whose family scope may have changed) or a member of the same family: allowed.
        // Anyone else: fail closed and leave a security trail in the device's own family log.
        if (existing.UserId != userId && existing.FamilyId != familyId)
        {
            await LogSecurityEventAsync(
                familyId: existing.FamilyId,
                userId: userId,
                deviceId: req.DeviceId,
                eventType: "DeviceTakeoverBlocked",
                severity: "Critical",
                details: "A registration attempt from outside this family was refused for this device.");
            _logger.LogWarning("Blocked cross-family device registration by user {UserId}", userId);
            return null;
        }

        var previousFamilyId = existing.FamilyId;
        existing.FamilyId = familyId;
        existing.UserId = userId;
        existing.DeviceName = req.DeviceName;
        existing.Brand = req.Brand;
        existing.Model = req.Model;
        existing.OsName = req.OsName;
        existing.OsVersion = req.OsVersion;
        existing.AppVersion = req.AppVersion;
        existing.BatteryLevel = req.BatteryLevel;
        existing.IsCharging = req.IsCharging;
        existing.LastActiveAt = now;

        await _devices.ReplaceOneAsync(d => d.DeviceId == req.DeviceId && d.FamilyId == previousFamilyId, existing);
        return existing;
    }

    /// <summary>
    /// Ingests a new GPS location reading, updates device's last known position, and stores historical breadcrumb.
    /// Returns null (and stores nothing) unless the device is registered in the caller's family, so a caller
    /// can neither overwrite another family's device position nor plant breadcrumbs for unknown devices.
    /// </summary>
    public async Task<FamLocation?> RecordLocationAsync(string userId, FamLocationReportRequest req)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        var now = DateTime.UtcNow;

        var device = await _devices.Find(d => d.DeviceId == req.DeviceId && d.FamilyId == familyId).FirstOrDefaultAsync();
        if (device is null) return null;
        var isLost = device.IsLost;

        var location = new FamLocation
        {
            DeviceId = req.DeviceId,
            FamilyId = familyId,
            UserId = userId,
            Latitude = req.Latitude,
            Longitude = req.Longitude,
            Altitude = req.Altitude,
            Accuracy = req.Accuracy,
            Speed = req.Speed,
            BatteryLevel = req.BatteryLevel,
            Address = req.Address,
            IsLostPing = isLost,
            RecordedAt = now
        };

        await _locations.InsertOneAsync(location);

        device.LastActiveAt = now;
        if (req.BatteryLevel.HasValue)
        {
            device.BatteryLevel = req.BatteryLevel.Value;
        }
        if (req.IsCharging.HasValue)
        {
            device.IsCharging = req.IsCharging.Value;
        }

        device.LastLocation = new FamLocationSnapshot
        {
            Latitude = req.Latitude,
            Longitude = req.Longitude,
            Altitude = req.Altitude,
            Accuracy = req.Accuracy,
            Speed = req.Speed,
            Address = req.Address,
            RecordedAt = now
        };

        await _devices.ReplaceOneAsync(d => d.DeviceId == req.DeviceId && d.FamilyId == familyId, device);

        // Low battery alert log if under 15% and discharging
        if (req.BatteryLevel is <= 15 && req.IsCharging == false)
        {
            await LogSecurityEventAsync(
                familyId: familyId,
                userId: userId,
                deviceId: req.DeviceId,
                eventType: "BatteryCritical",
                severity: "Warning",
                details: $"Device battery critically low at {req.BatteryLevel}%");
        }

        return location;
    }

    /// <summary>
    /// Lists all devices enrolled in the user's family circle.
    /// </summary>
    public async Task<IReadOnlyList<FamDevice>> GetFamilyDevicesAsync(string userId)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        return await _devices.Find(d => d.FamilyId == familyId).ToListAsync();
    }

    /// <summary>
    /// Retrieves historical location breadcrumbs for a specific device.
    /// </summary>
    public async Task<IReadOnlyList<FamLocation>> GetDeviceHistoryAsync(string userId, string deviceId, int hours = 24)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        var since = DateTime.UtcNow.AddHours(-Math.Clamp(hours, 1, 168)); // up to 7 days

        return await _locations.Find(l => l.DeviceId == deviceId && l.FamilyId == familyId && l.RecordedAt >= since)
            .SortByDescending(l => l.RecordedAt)
            .Limit(300)
            .ToListAsync();
    }

    /// <summary>
    /// Toggles Lost Mode for a device (triggers alerts, custom message, and high-frequency tracking).
    /// </summary>
    public async Task<FamDevice?> SetLostModeAsync(string userId, string deviceId, FamLostModeRequest req)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        var device = await _devices.Find(d => d.DeviceId == deviceId && d.FamilyId == familyId).FirstOrDefaultAsync();

        if (device is null) return null;

        device.IsLost = req.IsLost;
        device.LostMessage = req.LostMessage;
        device.LastActiveAt = DateTime.UtcNow;

        await _devices.ReplaceOneAsync(d => d.DeviceId == deviceId && d.FamilyId == familyId, device);

        await LogSecurityEventAsync(
            familyId: familyId,
            userId: userId,
            deviceId: deviceId,
            eventType: req.IsLost ? "MarkedLost" : "LostModeDeactivated",
            severity: req.IsLost ? "Critical" : "Info",
            details: req.IsLost
                ? $"Device marked as LOST! Recovery message: '{req.LostMessage}'"
                : "Device marked as recovered/found.");

        return device;
    }

    /// <summary>
    /// Retrieves paginated security and tracking audit logs for the family.
    /// </summary>
    public async Task<IReadOnlyList<FamAuditLog>> GetAuditLogsAsync(string userId, int limit = 50)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        return await _auditLogs.Find(l => l.FamilyId == familyId)
            .SortByDescending(l => l.Timestamp)
            .Limit(Math.Clamp(limit, 10, 200))
            .ToListAsync();
    }

    /// <summary>
    /// Creates an ephemeral QR pairing session token.
    /// </summary>
    public async Task<FamQrSession> CreateQrSessionAsync(string userId, FamCreateQrRequest req)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        var code = $"FAM-{Guid.NewGuid():N}"[..16].ToUpperInvariant();
        var now = DateTime.UtcNow;

        var session = new FamQrSession
        {
            SessionCode = code,
            PayloadType = req.PayloadType,
            PayloadData = req.PayloadData,
            FamilyId = familyId,
            CreatedByUserId = userId,
            CreatedAt = now,
            ExpiresAt = now.AddMinutes(Math.Clamp(req.ExpirationMinutes, 1, 60)),
            IsUsed = false
        };

        await _qrSessions.InsertOneAsync(session);

        await LogSecurityEventAsync(
            familyId: familyId,
            userId: userId,
            deviceId: null,
            eventType: "QrGenerated",
            severity: "Info",
            details: $"Generated QR pairing token of type '{req.PayloadType}', valid for {req.ExpirationMinutes} min.");

        return session;
    }

    /// <summary>
    /// Validates and redeems a scanned QR token.
    /// </summary>
    public async Task<FamQrVerifyResult> VerifyQrSessionAsync(string userId, FamVerifyQrRequest req)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        var now = DateTime.UtcNow;

        // Redeem atomically: the unused + unexpired check and the "used" flag are one server-side
        // operation, so two concurrent scans cannot both redeem the same one-time code.
        var session = await _qrSessions.FindOneAndUpdateAsync(
            q => q.SessionCode == req.SessionCode && !q.IsUsed && q.ExpiresAt > now,
            Builders<FamQrSession>.Update
                .Set(q => q.IsUsed, true)
                .Set(q => q.UsedByDeviceId, req.DeviceId),
            new FindOneAndUpdateOptions<FamQrSession> { ReturnDocument = ReturnDocument.After });

        if (session is null)
        {
            // Read-only lookup purely to pick the right message; it redeems nothing.
            var existing = await _qrSessions.Find(q => q.SessionCode == req.SessionCode).FirstOrDefaultAsync();
            if (existing is null)
            {
                return new FamQrVerifyResult(false, "Invalid QR code. Session not found.", null, null);
            }

            return existing.IsUsed
                ? new FamQrVerifyResult(false, "This QR code has already been redeemed.", null, null)
                : new FamQrVerifyResult(false, "This QR code has expired.", null, null);
        }

        await LogSecurityEventAsync(
            familyId: familyId,
            userId: userId,
            deviceId: req.DeviceId,
            eventType: "QrScanned",
            severity: "Info",
            details: $"QR token successfully scanned and redeemed by device {req.DeviceId}. Type: {session.PayloadType}");

        return new FamQrVerifyResult(true, "QR code verified successfully.", session.PayloadType, session.PayloadData);
    }

    private async Task LogSecurityEventAsync(
        string familyId,
        string userId,
        string? deviceId,
        string eventType,
        string severity,
        string details)
    {
        try
        {
            var log = new FamAuditLog
            {
                FamilyId = familyId,
                UserId = userId,
                DeviceId = deviceId,
                EventType = eventType,
                Severity = severity,
                Details = details,
                Timestamp = DateTime.UtcNow
            };
            await _auditLogs.InsertOneAsync(log);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to persist security audit log.");
        }
    }

    /// <summary>
    /// Self-service wipe (Google Play data deletion compliance) of the caller's own data only: their
    /// devices and location history, QR sessions they created, synced contacts, call and SMS logs and chat
    /// messages. Other family members' records are never touched. The account itself is then closed
    /// (see <see cref="DeleteMobileUserAsync"/>), which revokes its sessions.
    /// </summary>
    public async Task DeleteAllUserDataAsync(string userId)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        var devices = await _devices.Find(d => d.UserId == userId).ToListAsync();
        var deviceIds = devices.Select(d => d.DeviceId).ToList();

        await _locations.DeleteManyAsync(l => l.UserId == userId || deviceIds.Contains(l.DeviceId));
        if (deviceIds.Count > 0)
        {
            await _devices.DeleteManyAsync(d => d.UserId == userId && deviceIds.Contains(d.DeviceId));
        }

        await _qrSessions.DeleteManyAsync(q => q.CreatedByUserId == userId);
        await _contacts.DeleteManyAsync(c => c.UserId == userId);
        await _calls.DeleteManyAsync(c => c.UserId == userId);
        await _sms.DeleteManyAsync(m => m.UserId == userId);
        await _messages.DeleteManyAsync(m => m.UserId == userId);
        // The user's spam reports go too; other family members' reports of the same numbers stay.
        await _spamReports.DeleteUserContributionsAsync(userId);

        await LogSecurityEventAsync(
            familyId: familyId,
            userId: userId,
            deviceId: null,
            eventType: "UserDataDeleted",
            severity: "Warning",
            details: $"A member deleted their own data: {deviceIds.Count} device(s) with location history, QR sessions, contacts, call/SMS logs and chat messages.");

        // Also close the mobile user account itself (soft delete + session revocation).
        await DeleteMobileUserAsync(userId);

        _logger.LogInformation("Wiped all FamSphere data for user {UserId}", userId);
    }

    /// <summary>
    /// Logs a public web-initiated deletion request (Google Play data deletion URL compliance).
    /// The email is kept only in the access-controlled audit store, never in the application log.
    /// </summary>
    public async Task QueueDataDeletionAsync(string email, string? reason)
    {
        await LogSecurityEventAsync(
            familyId: "PUBLIC_REQUEST",
            userId: email,
            deviceId: null,
            eventType: "PublicDeletionRequested",
            severity: "Warning",
            details: $"Public data deletion requested for email: {email}. Reason: {reason ?? "Self-service web request"}.");

        _logger.LogInformation("Public data deletion request queued");
    }

    // ==========================================
    // Mobile User Management (FamSphereDb.Fam_Users)
    // ==========================================

    /// <summary>
    /// Provisions a dedicated MobileUser account directly in AdminDb.
    /// An existing account (matched by email only) just gains the MobileUser role: its password is never
    /// changed here — that is <c>UsersController.ResetPassword</c>'s job, which also revokes sessions and
    /// audits the reset. Refused (Error set) when the email belongs to a deleted or privileged
    /// (Admin/Editor) account, or the requested username belongs to someone else.
    /// </summary>
    public async Task<ProvisionMobileUserResult> ProvisionMobileUserAsync(ProvisionMobileUserRequest request)
    {
        var email = request.Email.Trim().ToLowerInvariant();
        var username = string.IsNullOrWhiteSpace(request.Username) ? null : request.Username.Trim().ToLowerInvariant();

        var existing = await _adminUsers.Find(u => u.Email == email).FirstOrDefaultAsync();

        if (username is not null)
        {
            // Deleted accounts count too: a restore must not end up sharing a username with a new account.
            var usernameOwner = await _adminUsers.Find(u => u.Username == username).FirstOrDefaultAsync();
            if (usernameOwner is not null && usernameOwner.Id != existing?.Id)
            {
                return new ProvisionMobileUserResult(null, false, "That username belongs to another account.");
            }
        }

        if (existing is not null)
        {
            if (existing.IsDeleted)
            {
                return new ProvisionMobileUserResult(null, false, "An account with this email was deleted. Restore it from Users first.");
            }

            if (existing.Roles.Contains(Roles.Admin) || existing.Roles.Contains(Roles.Editor))
            {
                return new ProvisionMobileUserResult(null, false, "This email belongs to a privileged account; manage it from Users instead.");
            }

            var update = Builders<User>.Update
                .AddToSet(u => u.Roles, "MobileUser")
                .Set(u => u.UpdatedAt, DateTime.UtcNow);
            if (!string.IsNullOrWhiteSpace(request.DisplayName))
            {
                update = update.Set(u => u.DisplayName, request.DisplayName.Trim());
            }

            var updated = await _adminUsers.FindOneAndUpdateAsync(
                u => u.Id == existing.Id && !u.IsDeleted,
                update,
                new FindOneAndUpdateOptions<User> { ReturnDocument = ReturnDocument.After });
            if (updated is null)
            {
                return new ProvisionMobileUserResult(null, false, "The account changed while it was being updated. Try again.");
            }

            return new ProvisionMobileUserResult(
                new MobileUserDto(updated.Id, updated.Email, updated.Username, updated.DisplayName, updated.PhoneNumber, updated.Roles, updated.IsActive, updated.CreatedAt),
                false,
                null);
        }

        var newUser = new User
        {
            Email = email,
            Username = username,
            DisplayName = string.IsNullOrWhiteSpace(request.DisplayName) ? "Mobile User" : request.DisplayName.Trim(),
            PasswordHash = _passwords.Hash(request.Password),
            Roles = new List<string> { "MobileUser" },
            MustChangePassword = false, // Mobile app doesn't support "change password on first login"
        };

        await _adminUsers.InsertOneAsync(newUser);
        return new ProvisionMobileUserResult(
            new MobileUserDto(newUser.Id, newUser.Email, newUser.Username, newUser.DisplayName, newUser.PhoneNumber, newUser.Roles, newUser.IsActive, newUser.CreatedAt),
            true,
            null);
    }

    /// <summary>
    /// Lists all accounts from AdminDb that have the MobileUser role (or Admin role).
    /// </summary>
    public async Task<IReadOnlyList<MobileUserDto>> ListMobileUsersAsync()
    {
        var users = await _adminUsers.Find(u => !u.IsDeleted && (u.Roles.Contains("MobileUser") || u.Roles.Contains("Admin")))
            .ToListAsync();

        return users.Select(u => new MobileUserDto(
            u.Id,
            u.Email,
            u.Username,
            u.DisplayName,
            u.PhoneNumber,
            u.Roles,
            true,
            DateTime.UtcNow)).ToList();
    }

    /// <summary>
    /// Removes the MobileUser role from an account. If that was its only role the account is closed the
    /// same way <c>UsersController.Delete</c> does it: soft-deleted (kept for audit, marked inactive) and
    /// every refresh token revoked, so no session outlives the account.
    /// </summary>
    public async Task<bool> DeleteMobileUserAsync(string userId)
    {
        var user = await _adminUsers.Find(u => u.Id == userId && !u.IsDeleted).FirstOrDefaultAsync();
        if (user == null) return false;

        var remainingRoles = user.Roles.Where(r => r != "MobileUser").ToList();
        if (remainingRoles.Count == 0)
        {
            var result = await _adminUsers.UpdateOneAsync(u => u.Id == userId && !u.IsDeleted, Builders<User>.Update
                .Set(u => u.Roles, remainingRoles)
                .Set(u => u.IsDeleted, true)
                .Set(u => u.IsActive, false)
                .Set(u => u.UpdatedAt, DateTime.UtcNow));
            await RevokeSessionsAsync(userId);
            return result.MatchedCount > 0;
        }

        // Other roles remain: only drop MobileUser.
        await _adminUsers.UpdateOneAsync(u => u.Id == userId, Builders<User>.Update
            .Pull(u => u.Roles, "MobileUser")
            .Set(u => u.UpdatedAt, DateTime.UtcNow));
        return true;
    }

    private Task RevokeSessionsAsync(string userId) =>
        _refreshTokens.UpdateManyAsync(r => r.UserId == userId && r.RevokedAt == null,
            Builders<RefreshToken>.Update.Set(r => r.RevokedAt, DateTime.UtcNow));

    // ==========================================
    // Contacts Sync & Management (Fam_Contacts)
    // ==========================================

    public async Task<IReadOnlyList<FamContact>> SyncContactsAsync(string userId, SyncContactsRequest req)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        var contacts = req.Contacts.Select(c => new FamContact
        {
            UserId = userId,
            FamilyId = familyId,
            Name = c.Name,
            PhoneNumbers = c.PhoneNumbers ?? new(),
            Emails = c.Emails ?? new(),
            Company = c.Company,
            SyncedAt = DateTime.UtcNow
        }).ToList();

        // Refresh user's contacts
        await _contacts.DeleteManyAsync(c => c.UserId == userId);
        if (contacts.Count > 0)
        {
            await _contacts.InsertManyAsync(contacts);
        }

        return contacts;
    }

    public async Task<IReadOnlyList<FamContact>> ListContactsAsync(string userId)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        return await _contacts.Find(c => c.FamilyId == familyId)
            .SortBy(c => c.Name)
            .ToListAsync();
    }

    // ==========================================
    // Audio / Video Call Logging (Fam_Calls)
    // ==========================================

    public async Task<FamCallRecord> LogCallAsync(string userId, LogCallRequest req)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        var call = new FamCallRecord
        {
            UserId = userId,
            FamilyId = familyId,
            DeviceId = req.DeviceId,
            CallType = req.CallType,
            TargetNameOrPhone = req.TargetNameOrPhone,
            DurationSeconds = req.DurationSeconds,
            Status = req.Status,
            Timestamp = DateTime.UtcNow
        };
        await _calls.InsertOneAsync(call);
        return call;
    }

    public async Task<IReadOnlyList<FamCallRecord>> ListCallsAsync(string userId, int limit = 50)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        return await _calls.Find(c => c.FamilyId == familyId)
            .SortByDescending(c => c.Timestamp)
            .Limit(Math.Clamp(limit, 1, 200))
            .ToListAsync();
    }

    // ==========================================
    // Family Chat / Messaging (Fam_Messages)
    // ==========================================

    public async Task<FamChatMessage> SendMessageAsync(string userId, SendChatMessageRequest req, string senderName)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        var msg = new FamChatMessage
        {
            UserId = userId,
            FamilyId = familyId,
            SenderName = senderName,
            MessageText = req.MessageText,
            MessageType = req.MessageType ?? "Text",
            Timestamp = DateTime.UtcNow
        };
        await _messages.InsertOneAsync(msg);
        return msg;
    }

    public async Task<IReadOnlyList<FamChatMessage>> GetMessagesAsync(string userId, int limit = 100)
    {
        var (familyId, _) = await _familyHub.ResolveFamilyScopeAsync(userId);
        return await _messages.Find(m => m.FamilyId == familyId)
            .SortByDescending(m => m.Timestamp)
            .Limit(Math.Clamp(limit, 1, 300))
            .ToListAsync();
    }

    // ==========================================
    // App Versioning & In-App Google Play Updates
    // ==========================================

    public async Task<AppVersionCheckResponse> CheckAppVersionAsync(int clientVersionCode)
    {
        var config = await GetOrCreateAppVersionConfigAsync();

        var updateAvailable = config.LatestVersionCode > clientVersionCode;
        var isMandatory = updateAvailable && (clientVersionCode < config.MinSupportedVersionCode || config.IsMandatory);
        var marketUrl = "market://details?id=in.keshavsingh.famsphere";

        return new AppVersionCheckResponse(
            config.LatestVersionName,
            config.LatestVersionCode,
            config.MinSupportedVersionCode,
            updateAvailable,
            isMandatory,
            config.ReleaseNotes,
            config.PlayStoreUrl,
            marketUrl);
    }

    public Task<FamAppVersionConfig> GetAppVersionConfigAsync() => GetOrCreateAppVersionConfigAsync();

    /// <summary>
    /// Reads the singleton version config, seeding the defaults on first use. Concurrent first calls can
    /// both try the insert; the loser catches the duplicate key and re-reads the winner's document instead
    /// of failing with a 500.
    /// </summary>
    private async Task<FamAppVersionConfig> GetOrCreateAppVersionConfigAsync()
    {
        var config = await _appConfig.Find(c => c.Id == "famsphere_app_version").FirstOrDefaultAsync();
        if (config is not null) return config;

        config = new FamAppVersionConfig();
        try
        {
            await _appConfig.InsertOneAsync(config);
            return config;
        }
        catch (MongoWriteException ex) when (ex.WriteError?.Category == ServerErrorCategory.DuplicateKey)
        {
            return await _appConfig.Find(c => c.Id == config.Id).FirstOrDefaultAsync() ?? config;
        }
    }

    public async Task<FamAppVersionConfig> UpdateAppVersionConfigAsync(UpdateAppVersionConfigRequest req)
    {
        var config = new FamAppVersionConfig
        {
            Id = "famsphere_app_version",
            LatestVersionName = req.LatestVersionName,
            LatestVersionCode = req.LatestVersionCode,
            MinSupportedVersionCode = req.MinSupportedVersionCode,
            IsMandatory = req.IsMandatory,
            ReleaseNotes = req.ReleaseNotes,
            PlayStoreUrl = req.PlayStoreUrl,
            UpdatedAt = DateTime.UtcNow
        };

        await _appConfig.ReplaceOneAsync(c => c.Id == config.Id, config, new ReplaceOptions { IsUpsert = true });
        return config;
    }
}




