using Admin.Api.Models;
using Admin.Api.Services;
using KeshavSingh.Auth;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Admin.Api.Controllers;

/// <summary>
/// Family-shared spam-number reports for FamSphere's Android call screening: a number one
/// member reports is blocked or labelled on every phone in the family circle.
/// The family is always resolved from the authenticated user, never taken from the request.
/// </summary>
[ApiController]
[Route("api/family/spam-reports")]
[Authorize]
[EnableRateLimiting("family-spam-report")]
public sealed class FamilySpamReportsController : ControllerBase
{
    private readonly FamilySpamReportService _reports;

    public FamilySpamReportsController(FamilySpamReportService reports)
    {
        _reports = reports;
    }

    private string Me => User.GetUserId();

    /// <summary>Every spam report in the caller's family, newest first.</summary>
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<FamSpamReportDto>>> List()
        => Ok(await _reports.ListAsync(Me));

    /// <summary>Reports a number (or re-reports it, bumping the count and category).</summary>
    [HttpPost]
    public async Task<ActionResult<FamSpamReportDto>> Report([FromBody] FamSpamReportRequest request)
    {
        var error = FamilySpamReportService.Validate(request);
        if (error is not null) return BadRequest(new { error });

        try
        {
            return Ok(await _reports.ReportAsync(Me, request));
        }
        catch (InvalidOperationException ex)
        {
            return Conflict(new { error = ex.Message });
        }
    }

    /// <summary>Withdraws the caller's own report for a number; other members' reports remain.</summary>
    [HttpDelete("{phoneNumber}")]
    public async Task<IActionResult> Remove(string phoneNumber)
    {
        if (!FamilySpamReportService.TryNormalizePhone(phoneNumber, out _, out _))
            return BadRequest(new { error = "Enter a phone number of 3 to 20 digits." });
        return await _reports.RemoveMyReportAsync(Me, phoneNumber) ? NoContent() : NotFound();
    }
}
