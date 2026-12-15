using System.ComponentModel.DataAnnotations;
using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;

namespace Admin.Api.Models;

/// <summary>
/// Represents a mobile device installed with the FamSphere application.
/// Stored in MongoDB collection "Fam_Devices" in database "FamSphereDb".
/// </summary>
public sealed class FamDevice
{
    [BsonId]
    [BsonRepresentation(BsonType.ObjectId)]
    public string Id { get; set; } = string.Empty;

    [BsonElement("deviceId")]
    public string DeviceId { get; set; } = string.Empty;

    [BsonElement("familyId")]
    public string FamilyId { get; set; } = string.Empty;

    [BsonElement("userId")]
    public string UserId { get; set; } = string.Empty;

    [BsonElement("deviceName")]
    public string DeviceName { get; set; } = string.Empty;

    [BsonElement("brand")]
    public string Brand { get; set; } = string.Empty;

    [BsonElement("model")]
    public string Model { get; set; } = string.Empty;

    [BsonElement("osName")]
    public string OsName { get; set; } = string.Empty;

    [BsonElement("osVersion")]
    public string OsVersion { get; set; } = string.Empty;

    [BsonElement("appVersion")]
    public string AppVersion { get; set; } = string.Empty;

    [BsonElement("batteryLevel")]
    public int BatteryLevel { get; set; }

    [BsonElement("isCharging")]
    public bool IsCharging { get; set; }

    [BsonElement("isLost")]
    public bool IsLost { get; set; }

    [BsonElement("lostMessage")]
    public string? LostMessage { get; set; }

    [BsonElement("registeredAt")]
    public DateTime RegisteredAt { get; set; } = DateTime.UtcNow;

    [BsonElement("lastActiveAt")]
    public DateTime LastActiveAt { get; set; } = DateTime.UtcNow;

    [BsonElement("lastLocation")]
    public FamLocationSnapshot? LastLocation { get; set; }

    [BsonElement("capabilities")]
    public FamDeviceCapabilities Capabilities { get; set; } = new();
}

/// <summary>
/// Snapshot of the latest location attached directly to the device document.
/// </summary>


public sealed class FamDeviceCapabilities
{
    [BsonElement("locationTrackingEnabled")]
    public bool LocationTrackingEnabled { get; set; } = true;

    [BsonElement("callShieldEnabled")]
    public bool CallShieldEnabled { get; set; } = false;

    [BsonElement("smsSyncEnabled")]
    public bool SmsSyncEnabled { get; set; } = false;

    [BsonElement("contactsSyncEnabled")]
    public bool ContactsSyncEnabled { get; set; } = true;
}

/// <summary>
/// Snapshot of the latest location attached directly to the device document.
/// </summary>
public sealed class FamLocationSnapshot
{
    [BsonElement("latitude")]
    public double Latitude { get; set; }

    [BsonElement("longitude")]
    public double Longitude { get; set; }

    [BsonElement("altitude")]
    public double? Altitude { get; set; }

    [BsonElement("accuracy")]
    public double? Accuracy { get; set; }

    [BsonElement("speed")]
    public double? Speed { get; set; }

    [BsonElement("address")]
    public string? Address { get; set; }

    [BsonElement("recordedAt")]
    public DateTime RecordedAt { get; set; }
}

/// <summary>
/// Historical breadcrumb location record.
/// Stored in MongoDB collection "Fam_Locations" in database "FamSphereDb".
/// </summary>
public sealed class FamLocation
{
    [BsonId]
    [BsonRepresentation(BsonType.ObjectId)]
    public string Id { get; set; } = string.Empty;

    [BsonElement("deviceId")]
    public string DeviceId { get; set; } = string.Empty;

    [BsonElement("familyId")]
    public string FamilyId { get; set; } = string.Empty;

    [BsonElement("userId")]
    public string UserId { get; set; } = string.Empty;

    [BsonElement("latitude")]
    public double Latitude { get; set; }

    [BsonElement("longitude")]
    public double Longitude { get; set; }

    [BsonElement("altitude")]
    public double? Altitude { get; set; }

    [BsonElement("accuracy")]
    public double? Accuracy { get; set; }

    [BsonElement("speed")]
    public double? Speed { get; set; }

    [BsonElement("batteryLevel")]
    public int? BatteryLevel { get; set; }

    [BsonElement("address")]
    public string? Address { get; set; }

    [BsonElement("isLostPing")]
    public bool IsLostPing { get; set; }

    [BsonElement("recordedAt")]
    public DateTime RecordedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// Audit trail for security events (lost mode toggles, QR scans, battery critical, biometrics).
/// Stored in MongoDB collection "Fam_AuditLogs" in database "FamSphereDb".
/// </summary>
public sealed class FamAuditLog
{
    [BsonId]
    [BsonRepresentation(BsonType.ObjectId)]
    public string Id { get; set; } = string.Empty;

    [BsonElement("deviceId")]
    public string? DeviceId { get; set; }

    [BsonElement("familyId")]
    public string FamilyId { get; set; } = string.Empty;

    [BsonElement("userId")]
    public string UserId { get; set; } = string.Empty;

    [BsonElement("eventType")]
    public string EventType { get; set; } = string.Empty;

    [BsonElement("severity")]
    public string Severity { get; set; } = "Info";

    [BsonElement("details")]
    public string Details { get; set; } = string.Empty;

    [BsonElement("ipAddress")]
    public string? IpAddress { get; set; }

    [BsonElement("timestamp")]
    public DateTime Timestamp { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// Ephemeral QR session token for device onboarding, vault sharing, or pairing.
/// Stored in MongoDB collection "Fam_QrSessions" in database "FamSphereDb".
/// </summary>
public sealed class FamQrSession
{
    [BsonId]
    [BsonRepresentation(BsonType.ObjectId)]
    public string Id { get; set; } = string.Empty;

    [BsonElement("sessionCode")]
    public string SessionCode { get; set; } = string.Empty;

    [BsonElement("payloadType")]
    public string PayloadType { get; set; } = string.Empty;

    [BsonElement("payloadData")]
    public string PayloadData { get; set; } = string.Empty;

    [BsonElement("familyId")]
    public string FamilyId { get; set; } = string.Empty;

    [BsonElement("createdByUserId")]
    public string CreatedByUserId { get; set; } = string.Empty;

    [BsonElement("createdAt")]
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    [BsonElement("expiresAt")]
    public DateTime ExpiresAt { get; set; }

    [BsonElement("isUsed")]
    public bool IsUsed { get; set; }

    [BsonElement("usedByDeviceId")]
    public string? UsedByDeviceId { get; set; }
}

// ---- DTOs for Mobile API Communication ----
// Every request is bounded at the trust boundary ([ApiController] turns a violation into a 400) so a
// client cannot write unbounded strings or out-of-range values into FamSphereDb.

public sealed record FamDeviceRegisterRequest(
    [Required, MaxLength(128)] string DeviceId,
    [MaxLength(128)] string DeviceName,
    [MaxLength(128)] string Brand,
    [MaxLength(128)] string Model,
    [MaxLength(64)] string OsName,
    [MaxLength(64)] string OsVersion,
    [MaxLength(64)] string AppVersion,
    [Range(-1, 100)] int BatteryLevel,
    bool IsCharging
);

public sealed record FamLocationReportRequest(
    [Required, MaxLength(128)] string DeviceId,
    [Range(-90.0, 90.0)] double Latitude,
    [Range(-180.0, 180.0)] double Longitude,
    double? Altitude,
    double? Accuracy,
    double? Speed,
    [Range(-1, 100)] int? BatteryLevel,
    bool? IsCharging,
    [MaxLength(300)] string? Address
);

public sealed record FamLostModeRequest(
    bool IsLost,
    [MaxLength(500)] string? LostMessage
);

public sealed record FamCreateQrRequest(
    [Required, MaxLength(64)] string PayloadType,
    [Required, MaxLength(4000)] string PayloadData,
    [Range(1, 60)] int ExpirationMinutes = 15
);

public sealed record FamVerifyQrRequest(
    [Required, MaxLength(64)] string SessionCode,
    [Required, MaxLength(128)] string DeviceId
);

public sealed record FamQrVerifyResult(
    bool Success,
    string Message,
    string? PayloadType,
    string? PayloadData
);

public sealed record DataDeletionPublicRequest(
    [Required, EmailAddress, MaxLength(256)] string Email,
    [MaxLength(1000)] string? Reason
);

public sealed record MobileUserDto(
    string Id,
    string Email,
    string? Username,
    string DisplayName,
    string? PhoneNumber,
    IReadOnlyList<string> Roles,
    bool IsActive,
    DateTime CreatedAt
);

public sealed record ProvisionMobileUserRequest(
    [Required, EmailAddress, MaxLength(256)] string Email,
    [MaxLength(64)] string? Username,
    [MaxLength(120)] string DisplayName,
    [Required, MinLength(12), MaxLength(256)] string Password
);

/// <summary>
/// Outcome of provisioning a MobileUser. <see cref="Error"/> is set (and <see cref="User"/> null) when the
/// request conflicts with an existing account; <see cref="Created"/> distinguishes a new account from an
/// existing one that only gained the MobileUser role.
/// </summary>
public sealed record ProvisionMobileUserResult(
    MobileUserDto? User,
    bool Created,
    string? Error
);
