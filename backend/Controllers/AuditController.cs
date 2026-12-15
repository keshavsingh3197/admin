using System.Globalization;
using System.Text;
using Admin.Api.Dtos;
using Admin.Api.Services;
using KeshavSingh.Auth;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Admin.Api.Controllers;

/// <summary>
/// The audit trail — sign-ins, second factors, token reuse, and the administrative actions recorded
/// by <see cref="AdminAuditService"/>, in one timeline.
///
/// <para>Read-only by construction: there is no endpoint here that edits or deletes a row, because
/// an audit log an administrator can quietly edit is not an audit log. Ageing rows out is the
/// retention sweep's job (<see cref="DataRetentionService"/>), which is itself auditable.</para>
///
/// <para>Gated on <c>page.audit</c>, not merely on Admin: the trail names who signed in from where,
/// so it is closer to personal data than most screens and should be grantable on its own.</para>
/// </summary>
[ApiController]
[Route("api/audit")]
[Authorize]
[RequirePagePermission("page.audit")]
public sealed class AuditController : ControllerBase
{
    private readonly AdminAuditService _audit;

    public AuditController(AdminAuditService audit) => _audit = audit;

    /// <summary>
    /// A page of the trail, newest first.
    /// </summary>
    /// <param name="event">Exact event name, or a prefix ending in "." such as "admin." for the family.</param>
    /// <param name="q">Substring match on actor email, target, or IP.</param>
    [HttpGet]
    public async Task<ActionResult<AuditPageView>> List(
        [FromQuery] string? @event,
        [FromQuery] string? q,
        [FromQuery] bool? success,
        [FromQuery] DateTime? from,
        [FromQuery] DateTime? to,
        [FromQuery] int skip = 0,
        [FromQuery] int take = 50,
        CancellationToken ct = default)
    {
        var (items, total) = await _audit.QueryAsync(@event, q, success, from, to, skip, take, ct);

        var views = items.Select(x => new AuditEntryView(
            x.Id,
            x.Event,
            x.Success,
            string.IsNullOrWhiteSpace(x.Email) ? "(anonymous)" : x.Email,
            x.UserId,
            x.Target,
            x.Details,
            x.IpAddress,
            x.UserAgent,
            x.Timestamp)).ToList();

        return Ok(new AuditPageView(views, total, Math.Max(0, skip), Math.Clamp(take, 1, 200)));
    }

    /// <summary>Hard ceiling on one export, so a single request cannot pull the whole collection.</summary>
    internal const int MaxExportRows = 10_000;

    /// <summary>
    /// The filtered trail as CSV (newest first, at most <see cref="MaxExportRows"/> rows), for incident
    /// review. Same filters and the same <c>page.audit</c> gate as <see cref="List"/>. The file holds
    /// personal data (emails, IPs, user agents), so it is never cached and never logged; the export
    /// itself is recorded in the trail with the row count only.
    /// </summary>
    [HttpGet("export")]
    public async Task<IActionResult> Export(
        [FromQuery] string? @event,
        [FromQuery] string? q,
        [FromQuery] bool? success,
        [FromQuery] DateTime? from,
        [FromQuery] DateTime? to,
        CancellationToken ct = default)
    {
        var (items, truncated) = await _audit.ExportAsync(@event, q, success, from, to, MaxExportRows, ct);

        var csv = new StringBuilder();
        csv.Append("timestamp,event,success,email,userId,target,details,ipAddress,userAgent\r\n");
        foreach (var x in items)
        {
            AppendRow(csv,
                x.Timestamp.ToUniversalTime().ToString("o", CultureInfo.InvariantCulture),
                x.Event,
                x.Success ? "true" : "false",
                string.IsNullOrWhiteSpace(x.Email) ? "(anonymous)" : x.Email,
                x.UserId,
                x.Target,
                x.Details,
                x.IpAddress,
                x.UserAgent);
        }

        // Filters are summarised, not copied: the search box may hold an email address.
        await _audit.RecordAsync(AdminAuditEvents.AuditExported, "audit",
            $"{items.Count} row(s){(truncated ? " (capped)" : string.Empty)}; " +
            $"event filter: {(string.IsNullOrWhiteSpace(@event) ? "any" : "set")}; " +
            $"search filter: {(string.IsNullOrWhiteSpace(q) ? "none" : "set")}", ct: ct);

        Response.Headers.CacheControl = "no-store";
        if (truncated) Response.Headers["X-Audit-Export-Truncated"] = "true";

        var bytes = Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(csv.ToString())).ToArray();
        return File(bytes, "text/csv; charset=utf-8",
            $"audit-{DateTime.UtcNow.ToString("yyyyMMdd", CultureInfo.InvariantCulture)}.csv");
    }

    private static void AppendRow(StringBuilder sb, params string?[] cells)
    {
        for (var i = 0; i < cells.Length; i++)
        {
            if (i > 0) sb.Append(',');
            sb.Append(CsvCell(cells[i]));
        }
        sb.Append("\r\n");
    }

    /// <summary>
    /// One RFC 4180 cell, neutralised against CSV/formula injection: a value a spreadsheet would read
    /// as a formula (leading = + - @ tab or CR) is prefixed with a single quote, so an attacker-chosen
    /// user agent or target cannot execute when the file is opened.
    /// </summary>
    internal static string CsvCell(string? value)
    {
        if (string.IsNullOrEmpty(value)) return string.Empty;
        if (value[0] is '=' or '+' or '-' or '@' or '\t' or '\r') value = "'" + value;
        return value.IndexOfAny(new[] { ',', '"', '\r', '\n' }) >= 0
            ? "\"" + value.Replace("\"", "\"\"") + "\""
            : value;
    }

    /// <summary>The event names present in the data, for the viewer's filter.</summary>
    [HttpGet("events")]
    public async Task<ActionResult<IReadOnlyList<string>>> Events(CancellationToken ct) =>
        Ok(await _audit.DistinctEventsAsync(ct));
}
