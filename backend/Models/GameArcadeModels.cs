using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;

namespace Admin.Api.Models;

/// <summary>
/// Individual anonymous game arcade telemetry event (view, play, star, unstar) stored in AdminDb.
/// Only a one-way hashed visitor key and ISO country code are stored — never raw visitor IPs.
/// </summary>
public sealed class GameArcadeEvent
{
    [BsonId]
    [BsonRepresentation(BsonType.ObjectId)]
    public string Id { get; set; } = ObjectId.GenerateNewId().ToString();

    public string Slug { get; set; } = string.Empty;
    public string EventType { get; set; } = string.Empty;
    public string Country { get; set; } = "Unknown";
    public string VisitorKey { get; set; } = string.Empty;
    public DateTime Timestamp { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// Running all-time totals per game slug for O(1) global leaderboard queries.
/// </summary>
public sealed class GameArcadeTotal
{
    [BsonId]
    public string Slug { get; set; } = string.Empty;

    public long Views { get; set; }
    public long Plays { get; set; }
    public long Stars { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// Per-visitor star marker with deterministic composite _id (<c>{slug}:{visitorKey}</c>)
/// so each visitor can star a game at most once atomically.
/// </summary>
public sealed class GameArcadeStar
{
    [BsonId]
    public string Id { get; set; } = string.Empty;

    public string Slug { get; set; } = string.Empty;
    public string VisitorKey { get; set; } = string.Empty;
    public string Country { get; set; } = "Unknown";
    public DateTime StarredAt { get; set; } = DateTime.UtcNow;
}
