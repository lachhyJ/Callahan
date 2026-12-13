using Callahan.Api.Data;
using Callahan.Api.DTOs;
using Callahan.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Controllers;

// The Garmin rename queue. Callahan never talks to Garmin itself: it records
// the wanted name on the activity (GarminNamePending), and the sync container
// reads this queue, checks the live Garmin name, renames, and reports back.
// See GarminActivityNamer for which activities qualify.
[ApiController]
[Route("api/garmin-names")]
[Authorize]
public class GarminNamesController(AppDbContext db, GarminSyncClient? garmin = null) : ControllerBase
{
    [HttpGet("pending")]
    public async Task<ActionResult<List<PendingGarminNameDto>>> GetPending()
    {
        var pending = await db.Activities
            .Where(a => a.GarminNamePending != null && a.GarminActivityId != null)
            .OrderBy(a => a.Date)
            .Select(a => new PendingGarminNameDto(a.Id, a.GarminActivityId!, a.Notes, a.GarminNamePending!, a.GarminNameManual))
            .ToListAsync();
        return Ok(pending);
    }

    // The sync container's report for one activity. "renamed": Garmin now has
    // Name. "skipped": the live Garmin name wasn't the one Callahan expected
    // (renamed by hand in Garmin since the last sync), so it was left alone.
    [HttpPost("{id}/result")]
    public async Task<IActionResult> ReportResult(int id, GarminNameResultRequest request)
    {
        var a = await db.Activities.FirstOrDefaultAsync(x => x.Id == id);
        if (a is null) return NotFound();

        switch (request.Outcome)
        {
            case "renamed":
                a.Notes = request.Name;
                // A hand-typed name is protected like one typed in Garmin.
                a.GarminNameSet = a.GarminNameManual && a.GarminNamePending == request.Name ? null : request.Name;
                break;
            case "skipped":
                if (request.LiveName is not null) a.Notes = request.LiveName;
                break;
            default:
                return BadRequest(new { error = $"Unknown outcome '{request.Outcome}'." });
        }

        // Only clear the queue entry this report is about: a re-tag between
        // the read and the report has queued a newer name, which must survive.
        if (a.GarminNamePending == request.Name)
        {
            a.GarminNamePending = null;
            a.GarminNameManual = false;
        }

        await db.SaveChangesAsync();
        return NoContent();
    }

    // Where a rename stands, for the activity page's "sending…" line to poll.
    [HttpGet("{id}")]
    public async Task<ActionResult<GarminNameStatusDto>> GetStatus(int id)
    {
        var status = await db.Activities
            .Where(a => a.Id == id)
            .Select(a => new GarminNameStatusDto(a.Notes, a.GarminNamePending))
            .FirstOrDefaultAsync();
        return status is null ? NotFound() : Ok(status);
    }

    // Rename by hand from an activity page. Overrides any name, including one
    // typed in Garmin: the sync container skips its live-name check for it.
    [HttpPut("{id}")]
    public async Task<ActionResult<GarminNameStatusDto>> SetManual(int id, SetGarminNameRequest request)
    {
        var name = request.Name?.Trim();
        if (string.IsNullOrEmpty(name)) return BadRequest(new { error = "A name is required." });
        if (name.Length > MaxNameLength) return BadRequest(new { error = $"Keep it under {MaxNameLength} characters." });

        var a = await db.Activities.FirstOrDefaultAsync(x => x.Id == id);
        if (a is null) return NotFound();
        if (a.GarminActivityId is null) return BadRequest(new { error = "This activity isn't from Garmin." });

        if (name == a.Notes && a.GarminNamePending is null) return Ok(new GarminNameStatusDto(a.Notes, null));

        a.GarminNamePending = name;
        a.GarminNameManual = true;
        await db.SaveChangesAsync();
        if (garmin is not null) await garmin.KickNamePushAsync();
        return Ok(new GarminNameStatusDto(a.Notes, name));
    }

    // Garmin Connect's own title field accepts more, but nothing sensible
    // needs it, and a cap keeps a stray paste out of Garmin and Strava.
    private const int MaxNameLength = 80;

    // One-off sweep that gives every tournament game its full Garmin name
    // ("<tournament> vs <opponent>"), taking the opponent from the name typed
    // so far. Overrides hand names on purpose: they are the ones missing the
    // year. dryRun lists the changes without saving.
    [HttpPost("backfill-games")]
    public async Task<ActionResult<List<GarminNameBackfillDto>>> BackfillGames(bool dryRun = true)
    {
        var games = await db.Activities
            .Include(a => a.Tournament)
            .Include(a => a.ActivitySessionType)
            .Where(a => a.GarminActivityId != null && a.TournamentId != null
                && a.ActivitySessionType != null && a.ActivitySessionType.Name == GarminActivityNamer.GameTypeName)
            .OrderBy(a => a.Date).ThenBy(a => a.StartTimeLocal)
            .ToListAsync();

        var changes = new List<GarminNameBackfillDto>();
        foreach (var a in games)
        {
            var opponent = !string.IsNullOrWhiteSpace(a.Opponent) ? a.Opponent : GarminActivityNamer.OpponentFromName(a.Notes);
            var name = GarminActivityNamer.GameName(a.Tournament!.Name, opponent);
            if (name is null) continue;
            if (name != a.Notes || a.Opponent != opponent) changes.Add(new GarminNameBackfillDto(a.Id, a.Date, a.Notes, name, opponent));
            if (dryRun) continue;
            a.Opponent = opponent;
            if (name != a.Notes)
            {
                a.GarminNamePending = name;
                a.GarminNameManual = true;
            }
        }

        if (!dryRun)
        {
            await db.SaveChangesAsync();
            if (changes.Count > 0 && garmin is not null) await garmin.KickNamePushAsync();
        }
        return Ok(changes);
    }

    // One-off sweep for activities tagged before renaming existed. dryRun
    // lists what would be queued without saving; otherwise queues them and
    // kicks a push.
    [HttpPost("backfill")]
    public async Task<ActionResult<List<GarminNameBackfillDto>>> Backfill(bool dryRun = true)
    {
        var activities = await db.Activities
            .Include(a => a.ActivitySessionType)
            .Include(a => a.SessionTags).ThenInclude(t => t.SessionType)
            .Where(a => a.GarminActivityId != null && a.ActivitySessionTypeId != null)
            .OrderBy(a => a.Date)
            .ToListAsync();

        // QueueAsync sets GarminNamePending on the tracked entities either way;
        // a dry run simply never saves them.
        var queued = new List<GarminNameBackfillDto>();
        foreach (var a in activities)
        {
            var name = await GarminActivityNamer.QueueAsync(db, a);
            if (name is not null) queued.Add(new GarminNameBackfillDto(a.Id, a.Date, a.Notes, name));
        }

        if (!dryRun)
        {
            await db.SaveChangesAsync();
            if (queued.Count > 0 && garmin is not null) await garmin.KickNamePushAsync();
        }
        return Ok(queued);
    }
}
