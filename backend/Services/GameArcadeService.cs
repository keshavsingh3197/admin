using System.Text.RegularExpressions;
using Admin.Api.Dtos;
using Admin.Api.Models;
using MongoDB.Driver;

namespace Admin.Api.Services;

/// <summary>
/// Central MongoDB-backed telemetry & global leaderboard service for Keshav Games Arcade
/// (<c>games.keshavsingh.in</c>). Runs inside <c>Admin.Api</c> so no database credentials
/// ever exist in the public static arcade repository or browser bundle.
/// </summary>
public sealed class GameArcadeService
{
    private static readonly Regex SlugPattern = new("^[a-z0-9][a-z0-9-]{1,63}$", RegexOptions.CultureInvariant);
    private static readonly Regex CountryCodePattern = new("^[A-Z]{2}$", RegexOptions.CultureInvariant);

    private readonly IMongoCollection<GameArcadeEvent> _events;
    private readonly IMongoCollection<GameArcadeTotal> _totals;
    private readonly IMongoCollection<GameArcadeStar> _stars;

    public GameArcadeService(MongoDbService db)
    {
        _events = db.GetCollection<GameArcadeEvent>("game_arcade_events");
        _totals = db.GetCollection<GameArcadeTotal>("game_arcade_totals");
        _stars = db.GetCollection<GameArcadeStar>("game_arcade_stars");
    }

    public async Task EnsureIndexesAsync(CancellationToken ct = default)
    {
        await _events.Indexes.CreateManyAsync(new[]
        {
            new CreateIndexModel<GameArcadeEvent>(
                Builders<GameArcadeEvent>.IndexKeys.Descending(x => x.Timestamp).Ascending(x => x.Slug)),
            new CreateIndexModel<GameArcadeEvent>(
                Builders<GameArcadeEvent>.IndexKeys.Ascending(x => x.Slug).Descending(x => x.Timestamp)),
            new CreateIndexModel<GameArcadeEvent>(
                Builders<GameArcadeEvent>.IndexKeys.Ascending(x => x.Country).Descending(x => x.Timestamp)),
        }, ct);

        await _stars.Indexes.CreateOneAsync(
            new CreateIndexModel<GameArcadeStar>(Builders<GameArcadeStar>.IndexKeys.Ascending(x => x.Slug)),
            cancellationToken: ct);

        await _totals.Indexes.CreateOneAsync(
            new CreateIndexModel<GameArcadeTotal>(
                Builders<GameArcadeTotal>.IndexKeys.Descending(x => x.Plays).Descending(x => x.Stars)),
            cancellationToken: ct);
    }

    public async Task<TrackGameArcadeEventResponse> TrackEventAsync(
        string? rawSlug,
        string? rawEventType,
        string? rawCountry,
        string visitorKey,
        CancellationToken ct = default)
    {
        var slug = NormalizeSlug(rawSlug);
        var eventType = NormalizeEventType(rawEventType);
        var country = NormalizeCountryCode(rawCountry);
        var now = DateTime.UtcNow;

        var applied = true;
        long viewsDelta = 0;
        long playsDelta = 0;
        long starsDelta = 0;

        if (eventType == "star")
        {
            var starDoc = new GameArcadeStar
            {
                Id = BuildStarKey(slug, visitorKey),
                Slug = slug,
                VisitorKey = visitorKey,
                Country = country,
                StarredAt = now,
            };
            try
            {
                await _stars.InsertOneAsync(starDoc, cancellationToken: ct);
                starsDelta = 1;
            }
            catch (MongoWriteException ex) when (ex.WriteError?.Category == ServerErrorCategory.DuplicateKey)
            {
                applied = false;
            }
        }
        else if (eventType == "unstar")
        {
            var deleted = await _stars.DeleteOneAsync(x => x.Id == BuildStarKey(slug, visitorKey), ct);
            if (deleted.DeletedCount > 0)
                starsDelta = -1;
            else
                applied = false;
        }
        else if (eventType == "view")
        {
            viewsDelta = 1;
        }
        else if (eventType == "play")
        {
            playsDelta = 1;
        }

        GameArcadeTotal updated;
        if (applied)
        {
            var update = Builders<GameArcadeTotal>.Update
                .SetOnInsert(x => x.Slug, slug)
                .Inc(x => x.Views, viewsDelta)
                .Inc(x => x.Plays, playsDelta)
                .Inc(x => x.Stars, starsDelta)
                .Set(x => x.UpdatedAt, now);

            updated = await _totals.FindOneAndUpdateAsync(
                x => x.Slug == slug,
                update,
                new FindOneAndUpdateOptions<GameArcadeTotal>
                {
                    IsUpsert = true,
                    ReturnDocument = ReturnDocument.After,
                },
                ct);

            if (updated.Stars < 0)
            {
                await _totals.UpdateOneAsync(
                    x => x.Slug == slug && x.Stars < 0,
                    Builders<GameArcadeTotal>.Update.Set(x => x.Stars, 0),
                    cancellationToken: ct);
                updated.Stars = 0;
            }

            await _events.InsertOneAsync(new GameArcadeEvent
            {
                Slug = slug,
                EventType = eventType,
                Country = country,
                VisitorKey = visitorKey,
                Timestamp = now,
            }, cancellationToken: ct);
        }
        else
        {
            updated = await _totals.Find(x => x.Slug == slug).FirstOrDefaultAsync(ct)
                ?? new GameArcadeTotal { Slug = slug };
        }

        var metrics = ToMetrics(updated.Views, updated.Plays, updated.Stars);
        return new TrackGameArcadeEventResponse(true, slug, eventType, country, applied, metrics);
    }

    public async Task<GameArcadeLeaderboardResponse> GetLeaderboardAsync(
        string? rawRange,
        string? rawCountry,
        CancellationToken ct = default)
    {
        var range = NormalizeRange(rawRange);
        var countryFilter = NormalizeCountryFilter(rawCountry);
        var now = DateTime.UtcNow;

        if (range == "all" && countryFilter == "ALL")
        {
            var totals = await _totals.Find(FilterDefinition<GameArcadeTotal>.Empty).ToListAsync(ct);
            var bySlug = totals.ToDictionary(
                t => t.Slug,
                t => ToMetrics(t.Views, t.Plays, t.Stars),
                StringComparer.Ordinal);

            var allEventsForCountries = await _events
                .Find(FilterDefinition<GameArcadeEvent>.Empty)
                .Project(x => new GameArcadeEvent
                {
                    Slug = x.Slug,
                    EventType = x.EventType,
                    Country = x.Country,
                })
                .ToListAsync(ct);

            var (_, countries) = AggregateEvents(allEventsForCountries, "ALL");
            return new GameArcadeLeaderboardResponse(range, countryFilter, "admin-mongodb", bySlug, countries, now);
        }

        var since = GetRangeStartUtc(range, now);
        var filter = since.HasValue
            ? Builders<GameArcadeEvent>.Filter.Gte(x => x.Timestamp, since.Value)
            : FilterDefinition<GameArcadeEvent>.Empty;

        var windowEvents = await _events
            .Find(filter)
            .Project(x => new GameArcadeEvent
            {
                Slug = x.Slug,
                EventType = x.EventType,
                Country = x.Country,
            })
            .ToListAsync(ct);

        var (windowBySlug, windowCountries) = AggregateEvents(windowEvents, countryFilter);
        return new GameArcadeLeaderboardResponse(range, countryFilter, "admin-mongodb", windowBySlug, windowCountries, now);
    }

    public async Task<GameArcadeAdminSummaryResponse> GetAdminSummaryAsync(CancellationToken ct = default)
    {
        var now = DateTime.UtcNow;
        var since24h = now.AddHours(-24);

        var totals = await _totals.Find(FilterDefinition<GameArcadeTotal>.Empty).ToListAsync(ct);
        var events24h = await _events.CountDocumentsAsync(x => x.Timestamp >= since24h, cancellationToken: ct);
        var allEvents = await _events
            .Find(FilterDefinition<GameArcadeEvent>.Empty)
            .Project(x => new GameArcadeEvent
            {
                Slug = x.Slug,
                EventType = x.EventType,
                Country = x.Country,
            })
            .ToListAsync(ct);

        var (_, countries) = AggregateEvents(allEvents, "ALL");

        var games = totals
            .Select(t => new GameArcadeRankedEntryDto(
                t.Slug,
                Math.Max(0, t.Views),
                Math.Max(0, t.Plays),
                Math.Max(0, t.Stars),
                ComputeScore(t.Views, t.Plays, t.Stars),
                t.UpdatedAt))
            .OrderByDescending(g => g.Score)
            .ThenByDescending(g => g.Plays)
            .ToList();

        return new GameArcadeAdminSummaryResponse(
            games.Sum(g => g.Views),
            games.Sum(g => g.Plays),
            games.Sum(g => g.Stars),
            events24h,
            games,
            countries,
            now);
    }

    public async Task ResetGameMetricsAsync(string? rawSlug, CancellationToken ct = default)
    {
        var slug = NormalizeSlug(rawSlug);
        await _totals.DeleteOneAsync(x => x.Slug == slug, ct);
        await _events.DeleteManyAsync(x => x.Slug == slug, ct);
        await _stars.DeleteManyAsync(x => x.Slug == slug, ct);
    }

    public static string BuildStarKey(string slug, string visitorKey) => $"{slug}:{visitorKey}";

    public static string NormalizeSlug(string? raw)
    {
        var slug = (raw ?? string.Empty).Trim().ToLowerInvariant();
        if (!SlugPattern.IsMatch(slug))
            throw new ArgumentException("Slug must be 2-64 lowercase alphanumeric or hyphen characters.");
        return slug;
    }

    public static string NormalizeEventType(string? raw)
    {
        var ev = (raw ?? string.Empty).Trim().ToLowerInvariant();
        return ev switch
        {
            "view" or "play" or "star" or "unstar" => ev,
            _ => throw new ArgumentException("Event must be one of: view, play, star, unstar."),
        };
    }

    public static string NormalizeRange(string? raw)
    {
        var r = (raw ?? string.Empty).Trim().ToLowerInvariant();
        return r is "today" or "week" or "month" or "all" ? r : "all";
    }

    public static string NormalizeCountryFilter(string? raw)
    {
        var code = (raw ?? string.Empty).Trim().ToUpperInvariant();
        if (string.IsNullOrEmpty(code) || code == "ALL") return "ALL";
        return CountryCodePattern.IsMatch(code) ? code : "ALL";
    }

    public static string NormalizeCountryCode(string? raw)
    {
        var code = (raw ?? string.Empty).Trim().ToUpperInvariant();
        return CountryCodePattern.IsMatch(code) ? code : "Unknown";
    }

    public static DateTime? GetRangeStartUtc(string range, DateTime utcNow) => range switch
    {
        "today" => new DateTime(utcNow.Year, utcNow.Month, utcNow.Day, 0, 0, 0, DateTimeKind.Utc),
        "week" => utcNow.AddDays(-7),
        "month" => utcNow.AddDays(-30),
        _ => null,
    };

    public static long ComputeScore(long views, long plays, long stars)
    {
        var v = Math.Max(0, views);
        var p = Math.Max(0, plays);
        var s = Math.Max(0, stars);
        return p * 3 + s * 5 + v;
    }

    public static GameArcadeMetricsDto ToMetrics(long views, long plays, long stars)
    {
        var v = Math.Max(0, views);
        var p = Math.Max(0, plays);
        var s = Math.Max(0, stars);
        return new GameArcadeMetricsDto(v, p, s, ComputeScore(v, p, s));
    }

    public static (Dictionary<string, GameArcadeMetricsDto> BySlug, List<GameArcadeCountryDto> Countries) AggregateEvents(
        IEnumerable<GameArcadeEvent> events,
        string countryFilter)
    {
        var normalizedFilter = NormalizeCountryFilter(countryFilter);
        var slugAcc = new Dictionary<string, (long Views, long Plays, long Stars)>(StringComparer.Ordinal);
        var countryAcc = new Dictionary<string, (long Views, long Plays, long Stars)>(StringComparer.Ordinal);

        foreach (var ev in events)
        {
            if (string.IsNullOrWhiteSpace(ev.Slug)) continue;
            var country = NormalizeCountryCode(ev.Country);

            var (dv, dp, ds) = ev.EventType switch
            {
                "view" => (1L, 0L, 0L),
                "play" => (0L, 1L, 0L),
                "star" => (0L, 0L, 1L),
                "unstar" => (0L, 0L, -1L),
                _ => (0L, 0L, 0L),
            };
            if (dv == 0 && dp == 0 && ds == 0) continue;

            // Always roll up all countries for the selected time window so country chips stay interactive.
            if (country != "Unknown")
            {
                countryAcc.TryGetValue(country, out var cCur);
                countryAcc[country] = (cCur.Views + dv, cCur.Plays + dp, cCur.Stars + ds);
            }

            if (normalizedFilter == "ALL" || string.Equals(country, normalizedFilter, StringComparison.Ordinal))
            {
                slugAcc.TryGetValue(ev.Slug, out var sCur);
                slugAcc[ev.Slug] = (sCur.Views + dv, sCur.Plays + dp, sCur.Stars + ds);
            }
        }

        var bySlug = slugAcc.ToDictionary(
            kv => kv.Key,
            kv => ToMetrics(kv.Value.Views, kv.Value.Plays, kv.Value.Stars),
            StringComparer.Ordinal);

        var countries = countryAcc
            .Select(kv =>
            {
                var m = ToMetrics(kv.Value.Views, kv.Value.Plays, kv.Value.Stars);
                return new GameArcadeCountryDto(kv.Key, m.Views, m.Plays, m.Stars, m.Score);
            })
            .OrderByDescending(c => c.Score)
            .ThenByDescending(c => c.Plays)
            .ThenBy(c => c.Country, StringComparer.Ordinal)
            .Take(25)
            .ToList();

        return (bySlug, countries);
    }
}
