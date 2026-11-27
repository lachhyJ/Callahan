using Callahan.Api.Data;
using Callahan.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Callahan.Api.Controllers;

public record WatchTokenStatusDto(string State, DateTime? ExpiresUtc, int? DaysLeft);

[ApiController]
[Authorize]
[Route("api/watch-token")]
public class WatchTokenController : ControllerBase
{
    private readonly AppDbContext _db;

    public WatchTokenController(AppDbContext db)
    {
        _db = db;
    }

    [HttpGet]
    public async Task<ActionResult<WatchTokenStatusDto>> Get()
    {
        var status = WatchTokenStore.Compute(await WatchTokenStore.GetAsync(_db), DateTime.UtcNow);
        return Ok(new WatchTokenStatusDto(status.State, status.ExpiresUtc, status.DaysLeft));
    }
}
