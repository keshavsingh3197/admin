using Admin.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Admin.Api.Controllers;

/// <summary>
/// Public ecosystem status endpoint consumed by keshavsingh.in/status and admin health dashboards.
/// </summary>
[ApiController]
[Route("api/status")]
public sealed class StatusController : ControllerBase
{
    private readonly EcosystemStatusService _status;

    public StatusController(EcosystemStatusService status)
    {
        _status = status;
    }

    /// <summary>
    /// Anonymous callers always get the cached report: only an Admin may force a fresh probe of every
    /// target, otherwise anyone could use <c>?refresh=true</c> to make the IdP fan out requests to all
    /// sibling services on every call.
    /// </summary>
    [HttpGet]
    [AllowAnonymous]
    [EnableRateLimiting("public-config")]
    public async Task<ActionResult<EcosystemStatusReportDto>> Get(
        [FromQuery] bool refresh = false,
        CancellationToken ct = default)
    {
        return Ok(await _status.GetStatusAsync(refresh && User.IsInRole(Roles.Admin), ct));
    }
}
