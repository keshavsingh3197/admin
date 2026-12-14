using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;

namespace Admin.Api.Models;

/// <summary>
/// A phone number that members of one family circle reported as spam (FamSphereDb "Fam_SpamReports").
/// One document per family + number; each reporting member is one entry in <see cref="Reporters"/>.
/// The mobile app's call screening blocks or labels these numbers on every family phone.
/// </summary>
public sealed class FamSpamReport
{
    [BsonId]
    [BsonRepresentation(BsonType.ObjectId)]
    public string Id { get; set; } = ObjectId.GenerateNewId().ToString();

    [BsonElement("familyId")]
    public string FamilyId { get; set; } = string.Empty;

    /// <summary>Match key: the last 10 digits (or all digits for shorter numbers).</summary>
    [BsonElement("numberKey")]
    public string NumberKey { get; set; } = string.Empty;

    /// <summary>Normalized number as first reported: "+" and digits, or digits only.</summary>
    [BsonElement("phoneNumber")]
    public string PhoneNumber { get; set; } = string.Empty;

    [BsonElement("reporters")]
    public List<FamSpamReporter> Reporters { get; set; } = new();

    [BsonElement("lastReportedAt")]
    public DateTime LastReportedAt { get; set; } = DateTime.UtcNow;

    /// <summary>Optimistic-concurrency token for read-modify-write updates.</summary>
    [BsonElement("version")]
    public int Version { get; set; }
}

public sealed class FamSpamReporter
{
    [BsonElement("userId")]
    public string UserId { get; set; } = string.Empty;

    [BsonElement("category")]
    public string Category { get; set; } = string.Empty;

    [BsonElement("note")]
    public string? Note { get; set; }

    /// <summary>How many times this member reported the number.</summary>
    [BsonElement("count")]
    public int Count { get; set; } = 1;

    [BsonElement("reportedAt")]
    public DateTime ReportedAt { get; set; } = DateTime.UtcNow;
}

public sealed record FamSpamReportRequest(string PhoneNumber, string Category, string? Note);

/// <summary>
/// What a family member sees. Other members' user ids are never returned — only whether the
/// caller is one of the reporters.
/// </summary>
public sealed record FamSpamReportDto(
    string PhoneNumber,
    string Category,
    string? Note,
    int Count,
    int ReporterCount,
    bool ReportedByMe,
    DateTime LastReportedAt);
