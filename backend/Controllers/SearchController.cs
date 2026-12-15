using Admin.Api.Dtos;
using Admin.Api.Models;
using Admin.Api.Services;
using KeshavSingh.Auth;
using KeshavSingh.Auth.Abstractions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Admin.Api.Controllers;

/// <summary>
/// Cross-entity admin search ("visit" a matching Note/User/Website/Role/Group). Each section is
/// gated by the same permission as the page that owns it — <c>page.notes</c> and
/// <c>page.shortLinks</c> through <see cref="IPageAccessEvaluator"/> (the evaluator
/// <c>[RequirePagePermission]</c> uses), the rest by the Admin role — so search can never show
/// records the caller could not open directly.
/// </summary>
[ApiController]
[Route("api/search")]
[Authorize]
public sealed class SearchController : ControllerBase
{
    private readonly SearchService _search;
    private readonly IPageAccessEvaluator _access;
    private readonly ILogger<SearchController> _logger;

    public SearchController(SearchService search, IPageAccessEvaluator access, ILogger<SearchController> logger)
    {
        _search = search;
        _access = access;
        _logger = logger;
    }

    [HttpGet]
    public async Task<ActionResult<SearchResponseDto>> Get([FromQuery] string? q, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(q)) return Ok(new SearchResponseDto(Array.Empty<SearchResultDto>()));
        if (q.Length > SearchService.MaxQueryLength)
            return BadRequest(new { error = $"Search text can be at most {SearchService.MaxQueryLength} characters." });

        var userId = User.GetUserId();
        var isAdmin = User.IsInRole(Roles.Admin);
        var canNotes = await HasAccessAsync("page.notes", ct);
        var canShortLinks = await HasAccessAsync("page.shortLinks", ct);

        var results = await _search.SearchAsync(q, userId, canNotes, canShortLinks, isAdmin, ct);
        return Ok(new SearchResponseDto(results));
    }

    /// <summary>Resolves a page grant; an evaluation failure is logged and treated as deny.</summary>
    private async Task<bool> HasAccessAsync(string permissionKey, CancellationToken ct)
    {
        try
        {
            return await _access.HasAccessAsync(User, permissionKey, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "Page access evaluation failed for {PermissionKey}; denying search section.", permissionKey);
            return false;
        }
    }
}
