using System.ComponentModel.DataAnnotations;

namespace Admin.Api.Dtos;

// Anonymous game arcade beacon payload: bounded so one request cannot write oversized documents.
public sealed record TrackGameArcadeEventRequest(
    [Required, MaxLength(64)] string Slug,
    [Required, MaxLength(16)] string Event
);

public sealed record GameArcadeMetricsDto(
    long Views,
    long Plays,
    long Stars,
    long Score
);

public sealed record GameArcadeCountryDto(
    string Country,
    long Views,
    long Plays,
    long Stars,
    long Score
);

public sealed record GameArcadeLeaderboardResponse(
    string Range,
    string Country,
    string Source,
    IReadOnlyDictionary<string, GameArcadeMetricsDto> BySlug,
    IReadOnlyList<GameArcadeCountryDto> Countries,
    DateTime GeneratedAtUtc
);

public sealed record TrackGameArcadeEventResponse(
    bool Ok,
    string Slug,
    string Event,
    string Country,
    bool Applied,
    GameArcadeMetricsDto Totals
);

public sealed record GameArcadeRankedEntryDto(
    string Slug,
    long Views,
    long Plays,
    long Stars,
    long Score,
    DateTime UpdatedAt
);

public sealed record GameArcadeAdminSummaryResponse(
    long TotalViews,
    long TotalPlays,
    long TotalStars,
    long EventsLast24h,
    IReadOnlyList<GameArcadeRankedEntryDto> Games,
    IReadOnlyList<GameArcadeCountryDto> Countries,
    DateTime GeneratedAtUtc
);
