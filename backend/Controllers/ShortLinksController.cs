using System.Text.RegularExpressions;
using Admin.Api.Dtos;
using Admin.Api.Models;
using Admin.Api.Services;
using KeshavSingh.Auth;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Admin.Api.Controllers;

/// <summary>Manage short links. Public resolution/redirect lives at <see cref="ShortLinkRedirectController"/>.</summary>
[ApiController]
[Route("api/shortlinks")]
[Authorize] // Default-deny, same as Notes — a family utility, not scoped per-user.
[RequirePagePermission("page.shortLinks")]
public partial class ShortLinksController : ControllerBase
{
    // Audit event names follow the AdminAuditEvents "admin." prefix convention.
    private const string AuditLinkCreated = "admin.shortlink.created";
    private const string AuditLinkUpdated = "admin.shortlink.updated";
    private const string AuditLinkDeleted = "admin.shortlink.deleted";

    private readonly ShortLinkService _shortLinks;
    private readonly AdminAuditService _audit;

    public ShortLinksController(ShortLinkService shortLinks, AdminAuditService audit)
    {
        _shortLinks = shortLinks;
        _audit = audit;
    }

    [HttpGet]
    public async Task<ActionResult<List<ShortLink>>> GetAll() =>
        Ok(await _shortLinks.GetAllAsync());

    [HttpGet("{id}")]
    public async Task<ActionResult<ShortLink>> GetById(string id)
    {
        var link = await _shortLinks.GetByIdAsync(id);
        return link is null ? NotFound() : Ok(link);
    }

    [HttpPost]
    public async Task<ActionResult<ShortLink>> Create([FromBody] CreateShortLinkRequest req)
    {
        if (!ShortLinkService.IsValidTargetUrl(req.TargetUrl))
            return BadRequest("Target must be an absolute http:// or https:// URL.");

        if (!string.IsNullOrWhiteSpace(req.Code) && !CodePattern().IsMatch(req.Code))
            return BadRequest("Code must be 3-32 letters, numbers, hyphens or underscores.");

        try
        {
            var created = await _shortLinks.CreateAsync(req.TargetUrl, req.Code, req.ExpiresAt, User.GetUserId());
            await _audit.RecordAsync(AuditLinkCreated, created.Code, $"Target host: {TargetHost(created.TargetUrl)}");
            return CreatedAtAction(nameof(GetById), new { id = created.Id }, created);
        }
        catch (InvalidOperationException ex)
        {
            return Conflict(ex.Message);
        }
    }

    [HttpPut("{id}")]
    public async Task<IActionResult> Update(string id, [FromBody] UpdateShortLinkRequest req)
    {
        if (!ShortLinkService.IsValidTargetUrl(req.TargetUrl))
            return BadRequest("Target must be an absolute http:// or https:// URL.");

        var previous = await _shortLinks.UpdateAsync(id, req.TargetUrl, req.ExpiresAt);
        if (previous is null) return NotFound();

        await _audit.RecordAsync(AuditLinkUpdated, previous.Code,
            $"Target host: {TargetHost(previous.TargetUrl)} -> {TargetHost(req.TargetUrl)}");
        return NoContent();
    }

    [HttpDelete("{id}")]
    public async Task<IActionResult> Delete(string id)
    {
        var deleted = await _shortLinks.DeleteAsync(id);
        if (deleted is null) return NotFound();

        await _audit.RecordAsync(AuditLinkDeleted, deleted.Code, $"Target host: {TargetHost(deleted.TargetUrl)}");
        return NoContent();
    }

    /// <summary>Only the host is audited: the path and query of a target URL can carry personal data.</summary>
    private static string TargetHost(string url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var parsed) ? parsed.Host : "(invalid)";

    [GeneratedRegex("^[A-Za-z0-9_-]{3,32}$")]
    private static partial Regex CodePattern();
}
