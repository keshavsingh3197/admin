using System.ComponentModel.DataAnnotations;

namespace Admin.Api.Dtos;

public sealed record WebsiteOptionDto(
    string Key,
    string Name,
    string Url
);

public sealed record WebsiteStatusDto(
    bool IsReachable,
    int? StatusCode,
    long? ResponseMs,
    DateTime CheckedAtUtc
);

public sealed record WebsiteMetricsDto(
    long TotalUsers,
    long ActiveUsers,
    long ActiveSessions,
    long TotalNotes,
    long SuccessfulLoginsLast24h,
    long FailedLoginsLast24h,
    long VisitsLast24h,
    long UniqueVisitorsLast24h
);

public sealed record CountryMetricDto(
    string Country,
    long Visits
);

public sealed record PageMetricDto(
    string Path,
    long Visits
);

public sealed record VisitDetailDto(
    string Path,
    string Country,
    string? Referrer,
    DateTime Timestamp,
    string VisitorKey
);

public sealed record WebsiteDetailsDto(
    IReadOnlyList<CountryMetricDto> TopCountries,
    IReadOnlyList<PageMetricDto> TopPages,
    IReadOnlyList<VisitDetailDto> RecentVisits
);

public sealed record WebsiteDashboardDto(
    WebsiteOptionDto Website,
    WebsiteStatusDto Status,
    WebsiteMetricsDto Metrics,
    WebsiteDetailsDto Details
);

// Anonymous beacon payload: every field is bounded so one request cannot write an oversized document.
// Attributes sit on the constructor parameters (no `property:` target): MVC validates positional records
// through their parameters and throws if validation metadata is placed on the properties instead.
public sealed record TrackVisitRequest(
    [Required, MaxLength(64)] string WebsiteKey,
    [MaxLength(300)] string? Path,
    [MaxLength(500)] string? Referrer
);

public sealed record WebsiteTrafficRankDto(
    string WebsiteKey,
    string Name,
    string Url,
    long Visits24h,
    long UniqueVisitors24h,
    long Visits7d,
    long UniqueVisitors7d
);

public sealed record EcosystemPageMetricDto(
    string WebsiteKey,
    string Path,
    long Visits
);

public sealed record DailyTrafficPointDto(
    string Date,
    long Visits,
    long UniqueVisitors
);

public sealed record EcosystemOverviewDto(
    long TotalVisits24h,
    long UniqueVisitors24h,
    long TotalVisits7d,
    long UniqueVisitors7d,
    string? TopWebsiteKey,
    string? TopWebsiteName,
    IReadOnlyList<WebsiteTrafficRankDto> Websites,
    IReadOnlyList<EcosystemPageMetricDto> TopPages,
    IReadOnlyList<CountryMetricDto> TopCountries,
    IReadOnlyList<DailyTrafficPointDto> DailyTrend,
    DateTime GeneratedAtUtc
);
