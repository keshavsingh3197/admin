using Admin.Api.Models;
using Admin.Api.Services;
using KeshavSingh.Auth;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Admin.Api.Controllers;

/// <summary>
/// Dedicated API surface for the KeshavMobileApp (FamSphere) and Admin Family Hub.
/// Allows synchronizing chores, tasks, shared events, confidential credentials/vault,
/// family circle contacts, and broadcasting emergency SOS notifications.
/// All endpoints are secured with OAuth2 Bearer token authentication.
/// </summary>
[ApiController]
[Route("api/family")]
[Authorize]
public sealed class FamilyHubController : ControllerBase
{
    /// <summary>Upper bound on items per list in one sync, so a single request cannot write or
    /// trigger an unbounded number of upserts.</summary>
    internal const int MaxSyncItemsPerList = 500;

    private readonly FamilyHubService _familyHub;
    private readonly ILogger<FamilyHubController> _logger;

    public FamilyHubController(FamilyHubService familyHub, ILogger<FamilyHubController> logger)
    {
        _familyHub = familyHub;
        _logger = logger;
    }

    /// <summary>
    /// Fetches the latest consolidated family hub state (tasks, events, vault items, members).
    /// </summary>
    [HttpGet("state")]
    public async Task<ActionResult<FamilyHubState>> GetState()
    {
        var userId = User.GetUserId();
        var state = await _familyHub.GetStateAsync(userId);
        return Ok(state);
    }

    /// <summary>
    /// Synchronizes changes from mobile to MongoDB and returns the updated state.
    /// </summary>
    [HttpPost("sync")]
    public async Task<ActionResult<FamilyHubState>> Sync([FromBody] FamilySyncRequest request)
    {
        if ((request.Tasks?.Count ?? 0) > MaxSyncItemsPerList
            || (request.Events?.Count ?? 0) > MaxSyncItemsPerList
            || (request.VaultItems?.Count ?? 0) > MaxSyncItemsPerList
            || (request.Members?.Count ?? 0) > MaxSyncItemsPerList)
        {
            return BadRequest(new { error = $"A sync may contain at most {MaxSyncItemsPerList} items per list." });
        }

        var userId = User.GetUserId();
        var updatedState = await _familyHub.SyncAsync(userId, request);
        return Ok(updatedState);
    }

    /// <summary>
    /// Records an emergency SOS alert triggered from the mobile application. Nothing is pushed to the
    /// emergency contacts yet, so the response says so (<c>dispatched = false</c>) rather than implying
    /// anyone was alerted.
    /// </summary>
    [HttpPost("sos/broadcast")]
    public async Task<IActionResult> BroadcastSos([FromBody] FamilySosAlertRequest request)
    {
        var userId = User.GetUserId();
        await _familyHub.LogSosAlertAsync(userId, request);
        return Ok(new { success = true, dispatched = false, message = "SOS recorded." });
    }

    /// <summary>
    /// Deletes a specific family task.
    /// </summary>
    [HttpDelete("tasks/{id}")]
    public async Task<IActionResult> DeleteTask(string id)
    {
        var userId = User.GetUserId();
        var deleted = await _familyHub.DeleteTaskAsync(userId, id);
        return deleted ? NoContent() : NotFound();
    }

    /// <summary>
    /// Deletes a specific calendar event.
    /// </summary>
    [HttpDelete("events/{id}")]
    public async Task<IActionResult> DeleteEvent(string id)
    {
        var userId = User.GetUserId();
        var deleted = await _familyHub.DeleteEventAsync(userId, id);
        return deleted ? NoContent() : NotFound();
    }

    /// <summary>
    /// Deletes a specific vault item.
    /// </summary>
    [HttpDelete("vault/{id}")]
    public async Task<IActionResult> DeleteVault(string id)
    {
        var userId = User.GetUserId();
        var deleted = await _familyHub.DeleteVaultItemAsync(userId, id);
        return deleted ? NoContent() : NotFound();
    }

    /// <summary>
    /// Deletes a family member profile.
    /// </summary>
    [HttpDelete("members/{id}")]
    public async Task<IActionResult> DeleteMember(string id)
    {
        var userId = User.GetUserId();
        var deleted = await _familyHub.DeleteMemberAsync(userId, id);
        return deleted ? NoContent() : NotFound();
    }
}

