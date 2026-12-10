using Callahan.Api.Data;
using Callahan.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Callahan.Api.Controllers;

public record WatchTokenStatusDto(string State, DateTime? ExpiresUtc, int? DaysLeft, string? WatchBuild = null);

[ApiController]
[Authorize]
[Route("api/watch-token")]
public class WatchTokenController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly WatchRebuildClient _rebuild;

    public WatchTokenController(AppDbContext db, WatchRebuildClient rebuild)
    {
        _db = db;
        _rebuild = rebuild;
    }

    [HttpGet]
    public async Task<ActionResult<WatchTokenStatusDto>> Get()
    {
        var status = WatchTokenStore.Compute(await WatchTokenStore.GetAsync(_db), DateTime.UtcNow);
        var build = await WatchBuildStore.GetAsync(_db);
        return Ok(new WatchTokenStatusDto(status.State, status.ExpiresUtc, status.DaysLeft, build?.Build));
    }

    // Starts the rebuild thread on the MacBook (see WatchRebuildClient). The
    // thread's link arrives in Telegram; copying the result onto the watch is
    // still a USB step.
    [HttpPost("rebuild")]
    public async Task<IActionResult> Rebuild(CancellationToken ct)
    {
        try
        {
            await _rebuild.StartAsync(ct);
            return Ok(new { ok = true });
        }
        catch (WatchRebuildException ex)
        {
            return ex.Conflict
                ? Conflict(new { error = ex.Message })
                : StatusCode(StatusCodes.Status502BadGateway, new { error = ex.Message });
        }
    }
}
