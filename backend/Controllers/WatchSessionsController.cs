using System.Text.Json;
using Callahan.Api.Data;
using Callahan.Api.DTOs;
using Callahan.Api.Models;
using Callahan.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Controllers;

// The watch app data on an activity (see WatchSession). The Garmin sync reads
// it out of the original recording and PUTs it here once the activity and its
// laps and track are in.
[ApiController]
[Route("api/activities/{activityId}/watch-data")]
[Authorize]
public class WatchSessionsController(AppDbContext db) : ControllerBase
{
    public static readonly IReadOnlySet<string> BlockKinds =
        new HashSet<string> { "drill", "throwing", "gameplay", "misc" };

    private const int MaxNameLength = 40;
    private const int MaxBlocks = 200;
    // Block times come from FIT lap starts and elapsed times, the activity's
    // duration from Garmin's summary; they can disagree by a few seconds.
    private const int EndSlackSeconds = 5;

    [HttpPut]
    public async Task<ActionResult<WatchDataDto>> Put(int activityId, WatchDataRequest request)
    {
        var activity = await db.Activities
            .Include(a => a.ActivitySessionType)
            .Include(a => a.SessionTags).ThenInclude(t => t.SessionType)
            .Include(a => a.Laps).Include(a => a.Track)
            .AsSplitQuery() // one joined query repeats the track blob on every lap and tag row
            .FirstOrDefaultAsync(a => a.Id == activityId);
        if (activity is null) return NotFound();

        var type = await db.ActivitySessionTypes.FirstOrDefaultAsync(t => t.Id == request.SessionTypeId);
        if (type is null)
            return BadRequest(new { error = $"Unknown session type '{request.SessionTypeId}'." });
        if (type.ActivityType != activity.Type && type.Family != SessionTypeFamily.Field)
            return BadRequest(new { error = $"'{type.Name}' isn't valid for a {activity.Type} activity." });

        // Block times are wall-clock from the start (as the laps and track are),
        // while DurationSeconds is timer time: a paused session runs past it.
        var span = Math.Max(activity.DurationSeconds, ElapsedSeconds(activity.RawJson));

        var requested = request.Blocks ?? new List<WatchBlockData>();
        if (requested.Count > MaxBlocks) return BadRequest(new { error = "Too many blocks." });
        var blocks = new List<WatchBlock>();
        foreach (var b in requested.OrderBy(b => b.StartSeconds))
        {
            var name = b.Name?.Trim() ?? "";
            if (name.Length == 0 || name.Length > MaxNameLength)
                return BadRequest(new { error = $"A block name must be 1 to {MaxNameLength} characters." });
            if (b.Kind is null || !BlockKinds.Contains(b.Kind))
                return BadRequest(new { error = $"Unknown block kind '{b.Kind}'." });
            if (b.StartSeconds < 0 || b.EndSeconds <= b.StartSeconds
                || b.EndSeconds > span + EndSlackSeconds)
                return BadRequest(new { error = $"Block '{name}' has times outside the activity." });
            blocks.Add(new WatchBlock
            {
                Index = blocks.Count, Name = name, Kind = b.Kind,
                StartSeconds = b.StartSeconds, EndSeconds = b.EndSeconds,
                HalfTimeStarts = (request.HalfTimeLapStarts ?? [])
                    .Where(s => s >= b.StartSeconds && s < b.EndSeconds).ToList(),
            });
        }

        // Undone lap presses: fold each flagged lap back into the one before.
        var removedLaps = LapJoiner.Join(activity.Laps.ToList(), request.JoinedLapStarts ?? []);
        if (removedLaps.Count > 0)
        {
            db.ActivityLaps.RemoveRange(removedLaps);
            foreach (var lap in removedLaps) activity.Laps.Remove(lap);
        }

        var session = await db.WatchSessions.Include(w => w.Blocks).Include(w => w.SessionType)
            .FirstOrDefaultAsync(w => w.ActivityId == activityId);
        if (session is not null)
        {
            // A re-sync (--force-laps) refreshes the blocks but leaves the
            // type alone: it may have been changed by hand since. The old
            // blocks are orphaned by the swap, and EF deletes them.
            session.Blocks = blocks;
            if (removedLaps.Count > 0)
                ActivitiesController.ApplyLapDerivedAggregates(activity, activity.Laps.ToList(), activity.Track);
        }
        else
        {
            session = new WatchSession
            {
                ActivityId = activityId, ActivitySessionTypeId = type.Id, SessionType = type,
                CreatedAt = DateTime.UtcNow, Blocks = blocks,
            };
            db.WatchSessions.Add(session);
            // A retried upload can arrive after the type was picked by hand.
            if (!activity.SessionTypesSetByHand) Tag(activity, type);
            ActivitiesController.ApplyLapDerivedAggregates(activity, activity.Laps.ToList(), activity.Track);
            // No kick: the sync that sent this pushes the rename queue when it ends.
            await GarminActivityNamer.QueueAsync(db, activity);
        }

        await db.SaveChangesAsync();
        return Ok(ToDto(session));
    }

    // Garmin's wall-clock length of the activity, pauses included; 0 if absent.
    private static int ElapsedSeconds(string? rawJson)
    {
        if (string.IsNullOrEmpty(rawJson)) return 0;
        try
        {
            using var doc = JsonDocument.Parse(rawJson);
            return doc.RootElement.ValueKind == JsonValueKind.Object
                && doc.RootElement.TryGetProperty("elapsedDuration", out var e)
                && e.ValueKind == JsonValueKind.Number
                ? (int)Math.Ceiling(e.GetDouble()) : 0;
        }
        catch (JsonException)
        {
            return 0;
        }
    }

    [HttpGet]
    public async Task<ActionResult<WatchDataDto>> Get(int activityId)
    {
        var session = await db.WatchSessions.Include(w => w.SessionType).Include(w => w.Blocks)
            .FirstOrDefaultAsync(w => w.ActivityId == activityId);
        return session is null ? NotFound() : Ok(ToDto(session));
    }

    // The type picked on the watch becomes the activity's only session type.
    // It was chosen on purpose at the start of the session, so it replaces
    // the sync-time guess (not a later hand pick) and counts as confirmed for
    // the Garmin rename.
    private void Tag(Activity activity, ActivitySessionType type)
    {
        var stale = activity.SessionTags.Where(t => t.ActivitySessionTypeId != type.Id).ToList();
        db.ActivitySessionTags.RemoveRange(stale);
        foreach (var tag in stale) activity.SessionTags.Remove(tag);
        if (!activity.SessionTags.Any(t => t.ActivitySessionTypeId == type.Id))
            activity.SessionTags.Add(new ActivitySessionTag { ActivitySessionTypeId = type.Id, SessionType = type });
        activity.ActivitySessionTypeId = type.Id;
        activity.ActivitySessionType = type;
    }

    private static WatchDataDto ToDto(WatchSession w) => new(
        w.ActivitySessionTypeId, w.SessionType?.Name ?? "",
        w.Blocks.OrderBy(b => b.Index).Select(b => new WatchBlockDto(b.Name, b.Kind, b.StartSeconds, b.EndSeconds)).ToList());
}
