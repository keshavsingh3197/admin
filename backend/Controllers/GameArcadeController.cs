using Admin.Api.Dtos;
using Admin.Api.Models;
using Admin.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Admin.Api.Controllers;

/// <summary>
/// Public rate-limited game telemetry & leaderboard API for <c>games.keshavsingh.in</c>,
/// plus Admin moderation endpoints. Stores metrics centrally in AdminDb so zero MongoDB
/// credentials are ever exposed in the static games repository.
/// </summary>
[ApiController]
[Route("api/arcade")]
public sealed class GameArcadeController : ControllerBase
{
    private readonly GameArcadeService _arcade;

    public GameArcadeController(GameArcadeService arcade)
    {
        _arcade = arcade;
    }

    [HttpPost("events")]
    [AllowAnonymous]
    [EnableRateLimiting("game-arcade-event")]
    public async Task<ActionResult<TrackGameArcadeEventResponse>> TrackEvent(
        [FromBody] TrackGameArcadeEventRequest request,
        CancellationToken ct = default)
    {
        try
        {
            var country = GetCountryCode(Request);
            var ip = HttpContext.Connection.RemoteIpAddress?.ToString();
            var visitorKey = WebsiteVisitService.BuildVisitorKey(ip, Request.Headers.UserAgent.ToString());
            var result = await _arcade.TrackEventAsync(request.Slug, request.Event, country, visitorKey, ct);
            return Ok(result);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { error = ex.Message });
        }
    }

    [HttpGet("leaderboard")]
    [AllowAnonymous]
    [EnableRateLimiting("public-config")]
    public async Task<ActionResult<GameArcadeLeaderboardResponse>> Leaderboard(
        [FromQuery] string? range = "all",
        [FromQuery] string? country = "ALL",
        CancellationToken ct = default)
    {
        Response.Headers.CacheControl = "public, max-age=15";
        return Ok(await _arcade.GetLeaderboardAsync(range, country, ct));
    }

    [HttpGet("admin/summary")]
    [Authorize(Roles = Roles.Admin)]
    public async Task<ActionResult<GameArcadeAdminSummaryResponse>> AdminSummary(CancellationToken ct = default)
    {
        return Ok(await _arcade.GetAdminSummaryAsync(ct));
    }

    [HttpDelete("admin/games/{slug}")]
    [Authorize(Roles = Roles.Admin)]
    public async Task<IActionResult> ResetGameMetrics(string slug, CancellationToken ct = default)
    {
        try
        {
            await _arcade.ResetGameMetricsAsync(slug, ct);
            return NoContent();
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { error = ex.Message });
        }
    }

    private static string GetCountryCode(HttpRequest request)
    {
        var candidates = new[] { "CF-IPCountry", "X-Country-Code", "X-AppEngine-Country", "X-Vercel-IP-Country" };
        foreach (var key in candidates)
        {
            if (request.Headers.TryGetValue(key, out var value) && !string.IsNullOrWhiteSpace(value))
                return value.ToString().Trim().ToUpperInvariant();
        }

        return "Unknown";
    }
}
