using Admin.Api.Auth;
using Admin.Api.Dtos;
using Admin.Api.Services;
using KeshavSingh.Auth;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Admin.Api.Controllers;

/// <summary>
/// WebAuthn / FIDO2 passkeys for the identity provider.
///
/// <para>Registration and management (<c>/api/passkeys*</c>, <see cref="Authorize"/>) are performed
/// by the signed-in user. Sign-in (<c>/api/passkeys/login/*</c>, anonymous + rate-limited) is
/// usernameless: the browser offers a discoverable credential, the server verifies the assertion
/// and — on success — mints the very same SSO session a password login would, setting the shared
/// HttpOnly refresh cookie via <see cref="SessionMinter"/>.</para>
/// </summary>
[ApiController]
[Route("api/passkeys")]
[Authorize]
public sealed class PasskeyController : ControllerBase
{
    private readonly PasskeyService _passkeys;
    private readonly SessionMinter _sessions;

    public PasskeyController(PasskeyService passkeys, SessionMinter sessions)
    {
        _passkeys = passkeys;
        _sessions = sessions;
    }

    // ---- Registration (authenticated self-service) ----

    /// <summary>Starts adding a passkey. Requires step-up re-auth (the account password) in the
    /// body; a missing or wrong password is a 400 with the same <c>{ error }</c> shape as
    /// <see cref="Remove"/>. Rate-limited because it verifies the password.</summary>
    [HttpPost("register/begin")]
    [EnableRateLimiting("auth")]
    public async Task<ActionResult<PasskeyRegisterBeginResponse>> RegisterBegin(
        [FromBody] PasskeyRegisterBeginRequest? req, CancellationToken ct)
        => await Guard(() => _passkeys.BeginRegistrationAsync(User.GetUserId(), req?.Password, ct));

    [HttpPost("register/complete")]
    public async Task<ActionResult<PasskeyListItem>> RegisterComplete(
        PasskeyRegisterCompleteRequest req, CancellationToken ct)
        => await Guard(() => _passkeys.CompleteRegistrationAsync(
            User.GetUserId(),
            req,
            GetRequestOrigin(Request),
            Request.Headers.UserAgent.ToString(),
            ct));

    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<PasskeyListItem>>> List(CancellationToken ct)
        => Ok(await _passkeys.ListAsync(User.GetUserId(), ct));

    [HttpGet("capabilities")]
    public async Task<ActionResult<PasskeyCapabilitiesDto>> Capabilities(CancellationToken ct)
        => Ok(await _passkeys.GetCapabilitiesAsync(User.GetUserId(), ct));

    /// <summary>Removes a passkey. Requires step-up re-auth (the account password) in the body,
    /// which is why this is a POST rather than a bare DELETE.</summary>
    [HttpPost("{id}/remove")]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> Remove(string id, PasskeyRemoveRequest req, CancellationToken ct)
    {
        try
        {
            return await _passkeys.RemoveAsync(User.GetUserId(), id, req.Password, ct)
                ? NoContent() : NotFound();
        }
        catch (PasskeyException ex)
        {
            return BadRequest(new { error = ex.Message });
        }
    }

    // ---- Login (anonymous, usernameless) ----

    [HttpPost("login/begin")]
    [AllowAnonymous]
    [EnableRateLimiting("auth")]
    public async Task<ActionResult<PasskeyLoginBeginResponse>> LoginBegin(CancellationToken ct)
        => await Guard(() => _passkeys.BeginLoginAsync(ct));

    [HttpPost("login/complete")]
    [AllowAnonymous]
    [EnableRateLimiting("auth")]
    public async Task<ActionResult<SsoSessionResponse>> LoginComplete(
        PasskeyLoginCompleteRequest req, CancellationToken ct)
    {
        try
        {
            var user = await _passkeys.CompleteLoginAsync(req, ct);
            // Same single-app confinement as password login (SsoController): a MobileUser or
            // StudioUser must not obtain a session for another app through a passkey.
            var appKey = Request.Query["app"].ToString();
            if (AppRestrictedLogin.IsRestrictedAppUser(user.Roles, appKey, out var refusal))
                return StatusCode(StatusCodes.Status403Forbidden, new { error = refusal });
            return Ok(await _sessions.IssueAsync(user, Response, ct));
        }
        catch (PasskeyException ex)
        {
            return BadRequest(new { error = ex.Message });
        }
    }

    /// <summary>Maps the safe <see cref="PasskeyException"/> message to a 400; fails closed.</summary>
    private async Task<ActionResult<T>> Guard<T>(Func<Task<T>> action)
    {
        try { return Ok(await action()); }
        catch (PasskeyException ex) { return BadRequest(new { error = ex.Message }); }
    }

    private static string? GetRequestOrigin(HttpRequest request)
    {
        if (request.Headers.TryGetValue("Origin", out var origin) && !string.IsNullOrWhiteSpace(origin))
            return origin.ToString().Trim();

        if (request.Headers.TryGetValue("Referer", out var referer)
            && Uri.TryCreate(referer.ToString(), UriKind.Absolute, out var uri))
        {
            return uri.GetLeftPart(UriPartial.Authority);
        }

        return null;
    }
}

/// <summary>Step-up body for <c>POST /api/passkeys/register/begin</c>: the account password.</summary>
public sealed record PasskeyRegisterBeginRequest(string? Password);
