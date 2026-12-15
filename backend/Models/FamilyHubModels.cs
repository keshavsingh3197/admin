using System.ComponentModel.DataAnnotations;
using MongoDB.Bson.Serialization.Attributes;

namespace Admin.Api.Models;

/// <summary>
/// A shared family chore, grocery, or errand item synchronized between the mobile app and Admin.
/// </summary>
public sealed class FamilyTask
{
    [BsonId]
    [MaxLength(128)]
    public string Id { get; set; } = string.Empty;

    [BsonElement("familyId")]
    public string FamilyId { get; set; } = string.Empty;

    [BsonElement("title")]
    [MaxLength(300)]
    public string Title { get; set; } = string.Empty;

    [BsonElement("category")]
    [MaxLength(40)]
    public string Category { get; set; } = "chore"; // grocery, chore, shopping, errand

    [BsonElement("completed")]
    public bool Completed { get; set; }

    [BsonElement("assignedTo")]
    [MaxLength(200)]
    public string? AssignedTo { get; set; }

    [BsonElement("priority")]
    public string Priority { get; set; } = "medium"; // low, medium, high

    [BsonElement("dueDate")]
    public string? DueDate { get; set; }

    [BsonElement("createdAt")]
    public long CreatedAt { get; set; }

    [BsonElement("updatedAt")]
    public long UpdatedAt { get; set; }

    [BsonElement("createdByUserId")]
    public string? CreatedByUserId { get; set; }
}

/// <summary>
/// A family calendar event, gathering, birthday or appointment.
/// </summary>
public sealed class FamilyEvent
{
    [BsonId]
    [MaxLength(128)]
    public string Id { get; set; } = string.Empty;

    [BsonElement("familyId")]
    public string FamilyId { get; set; } = string.Empty;

    [BsonElement("title")]
    [MaxLength(300)]
    public string Title { get; set; } = string.Empty;

    [BsonElement("type")]
    public string Type { get; set; } = "reminder"; // birthday, medical, anniversary, gathering, reminder

    [BsonElement("date")]
    public string Date { get; set; } = string.Empty; // YYYY-MM-DD

    [BsonElement("time")]
    public string? Time { get; set; }

    [BsonElement("notes")]
    [MaxLength(4000)]
    public string? Notes { get; set; }

    [BsonElement("attendees")]
    [MaxLength(100)]
    public List<string> Attendees { get; set; } = new();

    [BsonElement("createdAt")]
    public long CreatedAt { get; set; }

    [BsonElement("updatedAt")]
    public long UpdatedAt { get; set; }

    [BsonElement("createdByUserId")]
    public string? CreatedByUserId { get; set; }
}

/// <summary>
/// A confidential vault item (Wifi credentials, safe codes, medical IDs, policy numbers).
/// </summary>
public sealed class FamilyVaultItem
{
    [BsonId]
    [MaxLength(128)]
    public string Id { get; set; } = string.Empty;

    [BsonElement("familyId")]
    public string FamilyId { get; set; } = string.Empty;

    [BsonElement("title")]
    [MaxLength(300)]
    public string Title { get; set; } = string.Empty;

    [BsonElement("category")]
    [MaxLength(40)]
    public string Category { get; set; } = "security"; // wifi, security, document, health, finance

    /// <summary>
    /// The secret itself. Encrypted at rest (AES-GCM via DataProtector) by <c>FamilyHubService</c> and
    /// decrypted only when the owning family reads its state, so API clients always see plaintext.
    /// </summary>
    [BsonElement("secretValue")]
    [MaxLength(4000)]
    public string SecretValue { get; set; } = string.Empty;

    [BsonElement("description")]
    [MaxLength(4000)]
    public string? Description { get; set; }

    [BsonElement("updatedAt")]
    public long UpdatedAt { get; set; }

    [BsonElement("updatedByUserId")]
    public string? UpdatedByUserId { get; set; }
}

/// <summary>
/// Profile representation of a family member and emergency contact.
/// </summary>
public sealed class FamilyMemberProfile
{
    [BsonId]
    [MaxLength(128)]
    public string Id { get; set; } = string.Empty;

    [BsonElement("familyId")]
    public string FamilyId { get; set; } = string.Empty;

    [BsonElement("userId")]
    public string? UserId { get; set; }

    [BsonElement("name")]
    [MaxLength(200)]
    public string Name { get; set; } = string.Empty;

    [BsonElement("relation")]
    [MaxLength(80)]
    public string Relation { get; set; } = string.Empty;

    [BsonElement("phone")]
    [MaxLength(40)]
    public string Phone { get; set; } = string.Empty;

    [BsonElement("avatarColor")]
    [MaxLength(32)]
    public string AvatarColor { get; set; } = "#4F46E5";

    [BsonElement("status")]
    [MaxLength(80)]
    public string Status { get; set; } = "Home";

    [BsonElement("isEmergencyContact")]
    public bool IsEmergencyContact { get; set; }

    [BsonElement("updatedAt")]
    public long UpdatedAt { get; set; }
}

/// <summary>
/// Aggregated family hub state returned to the mobile app or admin dashboard.
/// </summary>
public sealed record FamilyHubState(
    string FamilyId,
    string FamilyName,
    IReadOnlyList<FamilyMemberProfile> Members,
    IReadOnlyList<FamilyTask> Tasks,
    IReadOnlyList<FamilyEvent> Events,
    IReadOnlyList<FamilyVaultItem> VaultItems,
    long LastSyncedAt);

/// <summary>
/// Sync request payload submitted from the mobile app.
/// </summary>
public sealed record FamilySyncRequest(
    string? FamilyId,
    List<FamilyMemberProfile>? Members,
    List<FamilyTask>? Tasks,
    List<FamilyEvent>? Events,
    List<FamilyVaultItem>? VaultItems,
    long? ClientTimestamp);

/// <summary>
/// SOS Emergency trigger request.
/// </summary>
public sealed record FamilySosAlertRequest(
    [MaxLength(128)] string? FamilyId,
    [MaxLength(1000)] string Message,
    [MaxLength(50)] List<string>? EmergencyContactNames,
    [Range(-90.0, 90.0)] double? Latitude,
    [Range(-180.0, 180.0)] double? Longitude);

