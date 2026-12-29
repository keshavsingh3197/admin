using Admin.Api.Models;
using Admin.Api.Services;
using Admin.Api.Startup;
using Xunit;

namespace Admin.Api.Tests;

public sealed class GameArcadeServiceTests
{
    [Theory]
    [InlineData("hakone-drift", "hakone-drift")]
    [InlineData("  Neon-Runner-3D  ", "neon-runner-3d")]
    [InlineData("a1", "a1")]
    public void NormalizeSlug_AcceptsValidSlugs(string input, string expected)
    {
        Assert.Equal(expected, GameArcadeService.NormalizeSlug(input));
    }

    [Theory]
    [InlineData("")]
    [InlineData("a")]
    [InlineData("../etc/passwd")]
    [InlineData("https://evil.com")]
    [InlineData("-leading-dash")]
    [InlineData("bad_underscore")]
    [InlineData("has space")]
    public void NormalizeSlug_RejectsUnsafeOrInvalidSlugs(string input)
    {
        Assert.Throws<ArgumentException>(() => GameArcadeService.NormalizeSlug(input));
    }

    [Theory]
    [InlineData("view", "view")]
    [InlineData("PLAY", "play")]
    [InlineData("star", "star")]
    [InlineData("unstar", "unstar")]
    public void NormalizeEventType_AcceptsAllowedTypes(string input, string expected)
    {
        Assert.Equal(expected, GameArcadeService.NormalizeEventType(input));
    }

    [Theory]
    [InlineData("")]
    [InlineData("delete")]
    [InlineData("$inc")]
    public void NormalizeEventType_RejectsUnknownTypes(string input)
    {
        Assert.Throws<ArgumentException>(() => GameArcadeService.NormalizeEventType(input));
    }

    [Theory]
    [InlineData("today", "today")]
    [InlineData("WEEK", "week")]
    [InlineData("month", "month")]
    [InlineData("all", "all")]
    [InlineData("invalid", "all")]
    [InlineData(null, "all")]
    public void NormalizeRange_DefaultsSafely(string? input, string expected)
    {
        Assert.Equal(expected, GameArcadeService.NormalizeRange(input));
    }

    [Theory]
    [InlineData("in", "IN")]
    [InlineData("US", "US")]
    [InlineData("ALL", "ALL")]
    [InlineData("bad-header", "ALL")]
    [InlineData("", "ALL")]
    public void NormalizeCountryFilter_EnforcesIso2OrAll(string input, string expected)
    {
        Assert.Equal(expected, GameArcadeService.NormalizeCountryFilter(input));
    }

    [Fact]
    public void AggregateEvents_ComputesScoresAndCountryFilterCorrectly()
    {
        var events = new[]
        {
            new GameArcadeEvent { Slug = "hakone-drift", EventType = "view", Country = "IN" },
            new GameArcadeEvent { Slug = "hakone-drift", EventType = "play", Country = "IN" },
            new GameArcadeEvent { Slug = "hakone-drift", EventType = "star", Country = "IN" },
            new GameArcadeEvent { Slug = "hakone-drift", EventType = "play", Country = "US" },
            new GameArcadeEvent { Slug = "neon-hopper", EventType = "play", Country = "JP" },
            new GameArcadeEvent { Slug = "neon-hopper", EventType = "unstar", Country = "JP" }, // clamps to 0
        };

        var (allBySlug, allCountries) = GameArcadeService.AggregateEvents(events, "ALL");
        Assert.Equal(1, allBySlug["hakone-drift"].Views);
        Assert.Equal(2, allBySlug["hakone-drift"].Plays);
        Assert.Equal(1, allBySlug["hakone-drift"].Stars);
        Assert.Equal(12, allBySlug["hakone-drift"].Score); // 2*3 + 1*5 + 1
        Assert.Equal(0, allBySlug["neon-hopper"].Stars);
        Assert.Equal(3, allCountries.Count);
        Assert.Equal("IN", allCountries[0].Country);

        // Filtering by US keeps only US game metrics while still returning all active countries for filter chips.
        var (usBySlug, usCountries) = GameArcadeService.AggregateEvents(events, "US");
        Assert.Single(usBySlug);
        Assert.Equal(1, usBySlug["hakone-drift"].Plays);
        Assert.Equal(0, usBySlug["hakone-drift"].Stars);
        Assert.Equal(3, usCountries.Count);
    }

    [Theory]
    [InlineData("https://games.keshavsingh.in", true, "https://games.keshavsingh.in")]
    [InlineData("https://katha.keshavsingh.in", true, "https://katha.keshavsingh.in")]
    public void DynamicCors_AllowsGamesAndKathaSubdomains(string url, bool allowed, string expectedOrigin)
    {
        Assert.Equal(allowed, DynamicEcosystemCorsPolicyProvider.IsAllowedFamilyOrigin(url, out var origin));
        Assert.Equal(expectedOrigin, origin);
    }
}
