using System.Linq.Expressions;
using System.Text.Json;
using System.Text.Json.Serialization;
using Callahan.Api.Data;
using Callahan.Api.DTOs;
using Callahan.Api.Models;
using Callahan.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/[controller]")]
public class ActivitiesController : ControllerBase
{
    private readonly AppDbContext _db;

    private readonly GarminSyncClient? _garmin;

    // GarminSyncClient is optional so unit tests can build the controller with
    // just a context; in the app DI supplies it.
    public ActivitiesController(AppDbContext db, GarminSyncClient? garmin = null)
    {
        _db = db;
        _garmin = garmin;
    }

    private const int RecoveryWindowDays = 7;

    // The one Ultimate session type that gets on/off-field lap classification -
    // it's the only one with sub rotations. Matches the seed in AppDbContext.
    private const string GameSessionTypeName = "Game";

    // ActivityTrack.SamplesJson is written and read only through these, so the
    // stored shape is fixed and inspectable ({"t":[...],"lat":[...],...}).
    // Null-skipping so a track synced without HR stores no "hr" key at all,
    // matching the rows written before HR was kept.
    internal static readonly JsonSerializerOptions TrackJson =
        new(JsonSerializerDefaults.Web) { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

    private async Task PurgeExpiredAsync()
    {
        var cutoff = DateTime.UtcNow.AddDays(-RecoveryWindowDays);
        var expired = await _db.Activities.IgnoreQueryFilters()
            .Where(a => a.DeletedAt != null && a.DeletedAt < cutoff)
            .ToListAsync();
        if (expired.Count == 0) return;

        _db.Activities.RemoveRange(expired);
        await _db.SaveChangesAsync();
    }

    [HttpGet]
    public async Task<ActionResult<List<ActivityDto>>> GetAll(
        DateOnly? start = null, DateOnly? end = null, string? type = null, string? sessionType = null)
    {
        await PurgeExpiredAsync();

        var query = _db.Activities.AsQueryable();
        if (start is not null) query = query.Where(a => a.Date >= start);
        if (end is not null) query = query.Where(a => a.Date <= end);
        if (type is not null)
        {
            if (!Enum.TryParse<ActivityType>(type, ignoreCase: true, out var activityType))
            {
                return BadRequest(new { error = $"Unknown activity type '{type}'." });
            }
            query = query.Where(a => a.Type == activityType);
        }
        // By name, not id - callers (the games list) know "Game" the way the
        // rest of the app does, not the seeded ActivitySessionType.Id. Matches
        // on ANY of the activity's tags, so filtering History by "Throws" still
        // finds a field session that had a throwing block on the same recording.
        if (sessionType is not null)
        {
            query = query.Where(a => a.SessionTags.Any(t => t.SessionType.Name == sessionType));
        }

        var activities = await query
            .Include(a => a.ActivitySessionType)
            .Include(a => a.Tournament)
            // Newest first, including within a day: Id order is sync order,
            // not play order (a re-sync or a late upload lands out of turn).
            // Activities with no start time sort after timed ones that day.
            .OrderByDescending(a => a.Date)
            .ThenByDescending(a => a.StartTimeLocal)
            .ThenByDescending(a => a.Id)
            .Select(ListProjection)
            .ToListAsync();

        // The tag set is a second query, not part of the projection above: a
        // correlated, ordered sub-select inside the scalar projection needs SQL
        // APPLY, which SQLite (dev and prod) doesn't support. Shape it in memory.
        var ids = activities.Select(d => d.Id).ToList();
        var tagRows = await _db.ActivitySessionTags
            .Where(t => ids.Contains(t.ActivityId))
            .Select(t => new
            {
                t.ActivityId,
                t.ActivitySessionTypeId,
                t.SessionType.Name,
                t.SessionType.SortOrder,
                ActivityType = t.SessionType.ActivityType.ToString(),
                Family = t.SessionType.Family.ToString(),
            })
            .ToListAsync();
        var tagsByActivity = tagRows.GroupBy(t => t.ActivityId).ToDictionary(g => g.Key, g => g.ToList());

        var withTags = activities.Select(d =>
        {
            if (!tagsByActivity.TryGetValue(d.Id, out var ts))
                return d with { SessionTypes = Array.Empty<ActivitySessionTypeDto>() };
            var list = ts
                .OrderByDescending(t => t.ActivitySessionTypeId == d.ActivitySessionTypeId)
                .ThenBy(t => t.SortOrder)
                .Select(t => new ActivitySessionTypeDto(t.ActivitySessionTypeId, t.Name, t.ActivityType, t.Family))
                .ToList();
            return d with { SessionTypes = list };
        }).ToList();

        return Ok(withTags);
    }

    [HttpGet("{id}")]
    public async Task<ActionResult<ActivityDto>> GetById(int id)
    {
        await PurgeExpiredAsync();

        var activity = await _db.Activities
            .Include(a => a.ActivitySessionType)
            .Include(a => a.SessionTags).ThenInclude(t => t.SessionType)
            .Include(a => a.Laps)
            .Include(a => a.Tournament)
            .FirstOrDefaultAsync(a => a.Id == id);
        if (activity is null) return NotFound();

        return Ok(await ToDtoAsync(activity));
    }

    // The on/off segments for one Ultimate game's timeline. Recomputed from the
    // stored raw track on every call - never persisted - so it can't go stale
    // against a FieldGeometryOptions retune the way a cached table would.
    // Degrades to 204 (never 500) for anything that isn't a classified Game
    // with a decodable track, same contract TryDecodeTrack already guarantees
    // in ApplyLapDerivedAggregates.
    [HttpGet("{id}/field-timeline")]
    public async Task<ActionResult<FieldTimelineDto>> GetFieldTimeline(int id)
    {
        var activity = await _db.Activities
            .Include(a => a.ActivitySessionType)
            .FirstOrDefaultAsync(a => a.Id == id);
        if (activity is null) return NotFound();

        if (activity.Type != ActivityType.Ultimate || activity.ActivitySessionType?.Name != GameSessionTypeName)
            return NoContent();

        var track = await _db.ActivityTracks.AsNoTracking().FirstOrDefaultAsync(t => t.ActivityId == id);
        if (track is null) return NoContent();

        var samples = TryDecodeTrack(track.SamplesJson);
        if (samples is null || samples.Count == 0) return NoContent();

        var laps = await _db.ActivityLaps.AsNoTracking().Where(l => l.ActivityId == id).ToListAsync();
        var geometry = LapFieldClassifier.AnalyseWithLaps(
            laps, samples, track.StartEpochMs, warmupRecorded: activity.WarmupRecorded);
        var totalSeconds = (int)Math.Round(samples[^1].T);
        var segments = geometry.Segments
            .Select(s => new FieldSegmentDto(s.OnField, (int)Math.Round(s.StartT), (int)Math.Round(s.EndT)))
            .ToList();

        var epoch = DateTimeOffset.FromUnixTimeMilliseconds(track.StartEpochMs).UtcDateTime;
        var lapDtos = LapFieldClassifier.PressedLaps(laps)
            .Select(l =>
            {
                double start = (l.StartTimeGmt!.Value - epoch).TotalSeconds;
                double end = start + (double)l.DurationSeconds!.Value;
                return new FieldTimelineLapDto(l.LapIndex,
                    (int)Math.Round(Math.Clamp(start, 0, totalSeconds)),
                    (int)Math.Round(Math.Clamp(end, 0, totalSeconds)),
                    LapFieldClassifier.LapKindOf(l), l.FieldState);
            })
            .Where(l => l.EndSec > l.StartSec)
            .ToList();

        return Ok(new FieldTimelineDto(totalSeconds, segments, lapDtos));
    }

    [HttpPost]
    public async Task<ActionResult<ActivityDto>> Create(CreateActivityRequest request)
    {
        if (!Enum.TryParse<ActivityType>(request.Type, ignoreCase: true, out var type))
        {
            return BadRequest(new { error = $"Unknown activity type '{request.Type}'." });
        }
        if (!Enum.TryParse<ActivitySource>(request.Source, ignoreCase: true, out var source))
        {
            return BadRequest(new { error = $"Unknown activity source '{request.Source}'." });
        }

        // Re-syncing the same Garmin activity should be idempotent, not create duplicates -
        // but should still pick up edits made in Garmin Connect after the first sync (e.g.
        // a renamed title, which lands in Notes). ActivitySessionTypeId is Callahan's own
        // classification and is deliberately left untouched on re-sync.
        if (request.GarminActivityId is not null)
        {
            var existing = await _db.Activities
                .Include(a => a.ActivitySessionType)
                .Include(a => a.SessionTags).ThenInclude(t => t.SessionType)
                .Include(a => a.Laps)
                .Include(a => a.Tournament)
                .FirstOrDefaultAsync(a => a.GarminActivityId == request.GarminActivityId);
            if (existing is not null)
            {
                existing.Date = request.Date;
                existing.Type = type;
                existing.Source = source;
                existing.DurationSeconds = request.DurationSeconds;
                existing.DistanceKm = request.DistanceKm;
                existing.Calories = request.Calories;
                existing.AvgHeartRate = request.AvgHeartRate;
                existing.Notes = request.Notes;
                // Null-coalesce so a manual re-POST without the field can't wipe
                // a blob a previous Garmin sync captured.
                existing.RawJson = request.RawJson ?? existing.RawJson;
                GarminActivityMetrics.Apply(existing, existing.RawJson);
                await _db.SaveChangesAsync();
                return Ok((await ToDtoAsync(existing)) with
                {
                    HasWatchData = await _db.WatchSessions.AnyAsync(w => w.ActivityId == existing.Id),
                });
            }
        }

        var activity = new Activity
        {
            Date = request.Date,
            Type = type,
            Source = source,
            DurationSeconds = request.DurationSeconds,
            DistanceKm = request.DistanceKm,
            Calories = request.Calories,
            AvgHeartRate = request.AvgHeartRate,
            Notes = request.Notes,
            GarminActivityId = request.GarminActivityId,
            RawJson = request.RawJson,
        };
        GarminActivityMetrics.Apply(activity, activity.RawJson);

        // Auto-attach to a tournament whose date range contains this game, so
        // creating the tournament (even in advance) is enough - the weekend's
        // games group themselves as they sync with no further action. Keyed on
        // Ultimate + date, deliberately NOT on the "Game" session type: at sync
        // time the activity isn't classified yet (that's UpdateSessionType,
        // which runs later), so requiring Game here would silently attach
        // nothing. Matches the backfill sweep's own Ultimate-only semantics.
        // New-activity branch only - a Garmin re-sync (above) never touches an
        // existing manual/auto assignment.
        if (type == ActivityType.Ultimate)
        {
            activity.Tournament = await _db.Tournaments
                .FirstOrDefaultAsync(t => t.StartDate <= activity.Date && activity.Date <= t.EndDate);
        }

        // Tag Ultimate activities at sync so the user doesn't have to confirm a
        // suggestion. New-activity branch only: a re-sync never reaches here, so
        // a tag the user changed or cleared is never overwritten.
        if (type == ActivityType.Ultimate && activity.SessionTags.Count == 0)
        {
            var name = UltimateSessionClassifier.Classify(
                activity.Notes, activity.StartTimeLocal, activity.DurationSeconds, activity.Tournament is not null);
            if (name is not null)
            {
                var sessionType = await _db.ActivitySessionTypes
                    .FirstOrDefaultAsync(t => t.Name == name && t.ActivityType == ActivityType.Ultimate);
                if (sessionType is not null)
                {
                    activity.ActivitySessionTypeId = sessionType.Id;
                    activity.ActivitySessionType = sessionType;
                    activity.SessionTags.Add(new ActivitySessionTag { ActivitySessionTypeId = sessionType.Id, SessionType = sessionType });

                    // Club Training is the one auto-tag trusted enough to rename
                    // on: it follows the fixed club slot. Other auto-tags stay
                    // guesses until set by hand. Nothing to kick: the sync run
                    // pushes queued names at its end.
                    if (sessionType.Name == UltimateSessionClassifier.ClubTraining)
                        await GarminActivityNamer.QueueAsync(_db, activity);
                }
            }
        }

        _db.Activities.Add(activity);
        await _db.SaveChangesAsync();

        return Ok((await ToDtoAsync(activity)) with { HasWatchData = false });
    }

    // Set an activity's session-type labels. PrimaryId is the primary label
    // (null clears the whole classification); TypeIds is the full set of extra
    // labels, with PrimaryId unioned in. Replaces the whole tag set each call,
    // same as the picker's "Done" sends it.
    [HttpPut("{id}/session-types")]
    public async Task<ActionResult<ActivityDto>> UpdateSessionTypes(int id, UpdateActivitySessionTagsRequest request)
    {
        var activity = await _db.Activities
            .Include(a => a.ActivitySessionType)
            .Include(a => a.SessionTags).ThenInclude(t => t.SessionType)
            .Include(a => a.Laps).Include(a => a.Track).Include(a => a.Tournament)
            .FirstOrDefaultAsync(a => a.Id == id);
        if (activity is null) return NotFound();

        var desiredIds = (request.TypeIds ?? new List<int>()).ToHashSet();
        if (request.PrimaryId is int primary) desiredIds.Add(primary);

        if (request.PrimaryId is null && desiredIds.Count > 0)
            return BadRequest(new { error = "A classified activity needs a primary session type." });

        // Validate every id: exists, and either matches this activity's
        // ActivityType or is a Field-family type (those are cross-type - a field
        // session gets recorded sometimes as a run, sometimes as an Ultimate).
        var types = new Dictionary<int, ActivitySessionType>();
        foreach (var typeId in desiredIds)
        {
            var sessionType = await _db.ActivitySessionTypes.FirstOrDefaultAsync(t => t.Id == typeId);
            if (sessionType is null)
                return BadRequest(new { error = $"Unknown activity session type '{typeId}'." });
            if (sessionType.ActivityType != activity.Type && sessionType.Family != SessionTypeFamily.Field)
                return BadRequest(new { error = $"'{sessionType.Name}' is a {sessionType.ActivityType} session type, not valid for a {activity.Type} activity." });
            types[typeId] = sessionType;
        }

        // Reconcile the tag set: drop what's no longer wanted, add what's new.
        var toRemove = activity.SessionTags.Where(t => !desiredIds.Contains(t.ActivitySessionTypeId)).ToList();
        _db.ActivitySessionTags.RemoveRange(toRemove);
        foreach (var gone in toRemove) activity.SessionTags.Remove(gone);

        foreach (var typeId in desiredIds)
        {
            if (activity.SessionTags.Any(t => t.ActivitySessionTypeId == typeId)) continue;
            activity.SessionTags.Add(new ActivitySessionTag { ActivitySessionTypeId = typeId, SessionType = types[typeId] });
        }

        activity.ActivitySessionTypeId = request.PrimaryId;
        activity.SessionTypesSetByHand = true;
        // Keep the primary nav in sync for ToDto / ApplyLapDerivedAggregates
        // (the classifier keys off ActivitySessionType.Name).
        activity.ActivitySessionType = request.PrimaryId is int p ? types[p] : null;

        // A manual re-classify can turn an activity into a Game (compute the
        // on/off-field split - this is also the path that catches a track that
        // synced before the activity was classified) or back out of one.
        ApplyLapDerivedAggregates(activity, activity.Laps.ToList(), activity.Track);

        // Setting the type by hand is the confirmation that the Garmin name
        // can follow it (sync-time auto-tags never reach this endpoint).
        var queuedName = await GarminActivityNamer.QueueAsync(_db, activity);

        await _db.SaveChangesAsync();

        if (queuedName is not null && _garmin is not null) await _garmin.KickNamePushAsync();

        return Ok(await ToDtoAsync(activity));
    }

    [HttpDelete("{id}")]
    public async Task<IActionResult> Delete(int id)
    {
        var activity = await _db.Activities.FirstOrDefaultAsync(a => a.Id == id);
        if (activity is null) return NotFound();

        activity.DeletedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        return NoContent();
    }

    [HttpGet("deleted")]
    public async Task<ActionResult<List<DeletedActivityDto>>> GetDeleted()
    {
        await PurgeExpiredAsync();

        var activities = await _db.Activities.IgnoreQueryFilters()
            .Where(a => a.DeletedAt != null)
            .Include(a => a.ActivitySessionType)
            .OrderByDescending(a => a.DeletedAt)
            .Select(a => new DeletedActivityDto(
                a.Id, a.Date, a.Type.ToString(), a.Source.ToString(), a.DurationSeconds, a.DistanceKm, a.Notes,
                a.ActivitySessionTypeId, a.ActivitySessionType == null ? null : a.ActivitySessionType.Name,
                a.DeletedAt!.Value))
            .ToListAsync();

        return Ok(activities);
    }

    [HttpPost("{id}/restore")]
    public async Task<ActionResult<ActivityDto>> Restore(int id)
    {
        var activity = await _db.Activities.IgnoreQueryFilters()
            .Include(a => a.ActivitySessionType)
            .Include(a => a.SessionTags).ThenInclude(t => t.SessionType)
            .Include(a => a.Laps)
            .Include(a => a.Tournament)
            .FirstOrDefaultAsync(a => a.Id == id && a.DeletedAt != null);
        if (activity is null) return NotFound();

        activity.DeletedAt = null;
        await _db.SaveChangesAsync();

        return Ok(await ToDtoAsync(activity));
    }

    // High-speed laps are exactly what Garmin's own IntensityType already
    // marks "ACTIVE" for a structured interval workout - no speed-threshold
    // heuristic needed, confirmed against a real High Speed Intervals
    // session via --dump-laps (2026-08-25).
    private const string HighSpeedIntensityType = ActivityLap.ActiveIntensityType;

    [HttpPut("{id}/laps")]
    public async Task<ActionResult<ActivityLapsResponse>> ReplaceLaps(int id, UpsertActivityLapsRequest request)
    {
        var activity = await _db.Activities
            .Include(a => a.ActivitySessionType)
            .Include(a => a.Laps)
            .Include(a => a.Track)
            .FirstOrDefaultAsync(a => a.Id == id);
        if (activity is null) return NotFound();

        // Laps are immutable per activity once Garmin has recorded them, so
        // a re-sync just replaces the whole set rather than trying to diff -
        // simpler and idempotent regardless of how many times it's called.
        _db.ActivityLaps.RemoveRange(activity.Laps);

        var laps = request.Laps.Select(l => new ActivityLap
        {
            ActivityId = id,
            LapIndex = l.LapIndex,
            IntensityType = l.IntensityType,
            DistanceM = l.DistanceM,
            DurationSeconds = l.DurationSeconds,
            MovingDurationSeconds = l.MovingDurationSeconds,
            AvgSpeedMps = l.AvgSpeedMps,
            MaxSpeedMps = l.MaxSpeedMps,
            AvgHeartRate = l.AvgHeartRate,
            MaxHeartRate = l.MaxHeartRate,
            StartTimeGmt = l.StartTimeGmt,
        }).ToList();

        _db.ActivityLaps.AddRange(laps);

        ApplyLapDerivedAggregates(activity, laps, activity.Track);

        await _db.SaveChangesAsync();

        return Ok(new ActivityLapsResponse(
            laps.OrderBy(l => l.LapIndex).Select(ToLapDto).ToList(),
            activity.HighSpeedDistanceM == null ? null : activity.HighSpeedDistanceM / 1000));
    }

    // Re-run the geometry classifier over every Ultimate Game activity with
    // laps or a track, in place, with no Garmin traffic - the raw track is
    // stored. This is what makes shipping provisional thresholds safe: retuning
    // is a constant change in FieldGeometryOptions/LapClassifierOptions, a
    // Version bump, and one POST. force=true does every Game; otherwise only
    // those on an older classifier version (or never classified).
    [HttpPost("laps/reclassify")]
    public async Task<ActionResult<ReclassifyResponse>> ReclassifyLaps(bool force = false)
    {
        var candidates = await _db.Activities
            .Include(a => a.ActivitySessionType)
            .Include(a => a.Laps)
            .Where(a => a.Type == ActivityType.Ultimate
                && a.ActivitySessionType != null
                && a.ActivitySessionType.Name == GameSessionTypeName
                && (a.Laps.Any() || a.Track != null)
                && (force
                    || a.LapClassifierVersion == null
                    || a.LapClassifierVersion < LapFieldClassifier.Version))
            .OrderBy(a => a.Date)
            .ToListAsync();

        var changes = new List<ReclassifyChange>();
        foreach (var activity in candidates)
        {
            var before = activity.LapClassifierMethod;
            // Load the track one at a time - never hold N ~100 KB blobs.
            var track = await _db.ActivityTracks.AsNoTracking()
                .FirstOrDefaultAsync(t => t.ActivityId == activity.Id);
            ApplyLapDerivedAggregates(activity, activity.Laps.ToList(), track);
            changes.Add(new ReclassifyChange(
                activity.Id, activity.Date, before, activity.LapClassifierMethod,
                activity.PointsPlayed, activity.AlternationViolations));
        }

        await _db.SaveChangesAsync();

        return Ok(new ReclassifyResponse(LapFieldClassifier.Version, changes.Count, changes));
    }

    // The GPS stream for one Ultimate activity. Deletes-and-reinserts the
    // single row (idempotent), then re-runs classification so a track arriving
    // after laps / session-type still lands.
    [HttpPut("{id}/track")]
    public async Task<ActionResult<ActivityTrackResponse>> ReplaceTrack(int id, UpsertTrackRequest request)
    {
        var activity = await _db.Activities
            .Include(a => a.ActivitySessionType)
            .Include(a => a.Laps)
            .Include(a => a.Track)
            .FirstOrDefaultAsync(a => a.Id == id);
        if (activity is null) return NotFound();
        if (activity.Type != ActivityType.Ultimate)
            return BadRequest(new { error = "Tracks are only stored for Ultimate activities." });

        if (activity.Track is not null) _db.ActivityTracks.Remove(activity.Track);

        var s = request.Samples;
        activity.Track = new ActivityTrack
        {
            ActivityId = id,
            StartEpochMs = request.StartEpochMs,
            SampleCount = request.SampleCount,
            MedianSpacingSec = request.MedianSpacingSec,
            SamplesJson = JsonSerializer.Serialize(s, TrackJson),
        };

        ApplyLapDerivedAggregates(activity, activity.Laps.ToList(), activity.Track);

        await _db.SaveChangesAsync();

        return Ok(new ActivityTrackResponse(
            activity.Track.SampleCount, activity.OnFieldSeconds, activity.OffFieldSeconds,
            activity.PointsPlayed, activity.LapClassifierMethod));
    }

    [HttpPut("{id}/cone-distance")]
    public async Task<ActionResult<ActivityDto>> UpdateConeDistance(int id, UpdateConeDistanceRequest request)
    {
        var activity = await _db.Activities
            .Include(a => a.ActivitySessionType)
            .Include(a => a.SessionTags).ThenInclude(t => t.SessionType)
            .Include(a => a.Laps).Include(a => a.Tournament).FirstOrDefaultAsync(a => a.Id == id);
        if (activity is null) return NotFound();

        activity.ConeDistanceM = request.ConeDistanceM;
        await _db.SaveChangesAsync();

        return Ok(await ToDtoAsync(activity));
    }

    // "Was a warmup recorded?" for an Ultimate game (true / false / null =
    // don't know). It fixes the gameplay start the field detector would
    // otherwise infer, so this activity is reclassified straight away - no
    // version bump or bulk reclassify, since every other activity is unchanged.
    [HttpPut("{id}/warmup")]
    public async Task<ActionResult<ActivityDto>> UpdateWarmupRecorded(int id, UpdateWarmupRecordedRequest request)
    {
        var activity = await _db.Activities
            .Include(a => a.ActivitySessionType)
            .Include(a => a.SessionTags).ThenInclude(t => t.SessionType)
            .Include(a => a.Laps).Include(a => a.Tournament)
            .FirstOrDefaultAsync(a => a.Id == id);
        if (activity is null) return NotFound();
        if (activity.Type != ActivityType.Ultimate)
            return BadRequest(new { error = "The warmup flag is only stored for Ultimate games." });

        activity.WarmupRecorded = request.WarmupRecorded;
        var track = await _db.ActivityTracks.AsNoTracking().FirstOrDefaultAsync(t => t.ActivityId == id);
        ApplyLapDerivedAggregates(activity, activity.Laps.ToList(), track);
        await _db.SaveChangesAsync();

        return Ok(ToDto(activity, track?.SampleCount ?? 0));
    }

    // Manual final score for an Ultimate game - Garmin has no team score, so
    // this is the only way "points played" gets a real denominator. Entered
    // as a pair; pass both null to clear.
    [HttpPut("{id}/score")]
    public async Task<ActionResult<ActivityDto>> UpdateScore(int id, UpdateActivityScoreRequest request)
    {
        var activity = await _db.Activities
            .Include(a => a.ActivitySessionType)
            .Include(a => a.SessionTags).ThenInclude(t => t.SessionType)
            .Include(a => a.Laps).Include(a => a.Tournament)
            .FirstOrDefaultAsync(a => a.Id == id);
        if (activity is null) return NotFound();
        if (activity.Type != ActivityType.Ultimate)
            return BadRequest(new { error = "A final score is only stored for Ultimate games." });
        if (request.FinalScoreFor is null != (request.FinalScoreAgainst is null))
            return BadRequest(new { error = "Provide both score values or neither." });
        if (request.FinalScoreFor is < 0 || request.FinalScoreAgainst is < 0)
            return BadRequest(new { error = "Scores can't be negative." });

        activity.FinalScoreFor = request.FinalScoreFor;
        activity.FinalScoreAgainst = request.FinalScoreAgainst;
        await _db.SaveChangesAsync();

        return Ok(await ToDtoAsync(activity));
    }

    // Post-game reflections, free text. Whitespace-only clears it. Kept apart
    // from Notes because the Garmin re-sync owns that field.
    public const int MaxReflectionLength = 20000;

    [HttpPut("{id}/reflection")]
    public async Task<ActionResult<ActivityDto>> UpdateReflection(int id, UpdateActivityReflectionRequest request)
    {
        var activity = await _db.Activities
            .Include(a => a.ActivitySessionType)
            .Include(a => a.SessionTags).ThenInclude(t => t.SessionType)
            .Include(a => a.Laps).Include(a => a.Tournament)
            .FirstOrDefaultAsync(a => a.Id == id);
        if (activity is null) return NotFound();

        var text = string.IsNullOrWhiteSpace(request.Reflection) ? null : request.Reflection.Trim();
        if (text is { Length: > MaxReflectionLength })
            return BadRequest(new { error = $"Reflections are limited to {MaxReflectionLength} characters." });

        activity.Reflection = text;
        await _db.SaveChangesAsync();
        return Ok(await ToDtoAsync(activity));
    }

    // Manual override for the auto-attach sweep - sets or clears (null) which
    // tournament this game belongs to. Not restricted to Ultimate at the DB
    // level (see Activity.TournamentId), so no type check here either; a
    // stray assignment on a non-Ultimate row is harmless and the frontend
    // never offers the picker for one.
    [HttpPut("{id}/tournament")]
    public async Task<ActionResult<ActivityDto>> UpdateTournament(int id, UpdateActivityTournamentRequest request)
    {
        var activity = await _db.Activities
            .Include(a => a.ActivitySessionType)
            .Include(a => a.SessionTags).ThenInclude(t => t.SessionType)
            .Include(a => a.Laps).Include(a => a.Tournament)
            .FirstOrDefaultAsync(a => a.Id == id);
        if (activity is null) return NotFound();

        if (request.TournamentId is not null)
        {
            var tournament = await _db.Tournaments.FirstOrDefaultAsync(t => t.Id == request.TournamentId);
            if (tournament is null)
            {
                return BadRequest(new { error = $"Unknown tournament '{request.TournamentId}'." });
            }
            activity.Tournament = tournament;
        }
        else
        {
            activity.Tournament = null;
        }

        // A game's Garmin name carries the tournament, so moving it re-derives
        // the name (only ever over a default or a name Callahan set itself).
        var queuedName = await GarminActivityNamer.QueueAsync(_db, activity);
        await _db.SaveChangesAsync();
        if (queuedName is not null && _garmin is not null) await _garmin.KickNamePushAsync();

        return Ok(await ToDtoAsync(activity));
    }

    public const int MaxOpponentLength = 60;

    // Who a game was against. Typing it is an explicit request for the Garmin
    // name, like the Rename control: it goes through even over a name typed in
    // Garmin, then counts as a hand name. Blank clears the opponent and leaves
    // the Garmin name as it is.
    [HttpPut("{id}/opponent")]
    public async Task<ActionResult<ActivityDto>> UpdateOpponent(int id, UpdateActivityOpponentRequest request)
    {
        var activity = await _db.Activities
            .Include(a => a.ActivitySessionType)
            .Include(a => a.SessionTags).ThenInclude(t => t.SessionType)
            .Include(a => a.Laps).Include(a => a.Tournament)
            .FirstOrDefaultAsync(a => a.Id == id);
        if (activity is null) return NotFound();
        if (activity.Type != ActivityType.Ultimate)
            return BadRequest(new { error = "An opponent is only stored for Ultimate games." });

        var text = string.IsNullOrWhiteSpace(request.Opponent) ? null : request.Opponent.Trim();
        if (text is { Length: > MaxOpponentLength })
            return BadRequest(new { error = $"Keep it under {MaxOpponentLength} characters." });

        activity.Opponent = text;

        string? wanted = null;
        if (activity.GarminActivityId is not null && activity.ActivitySessionType?.Name == GarminActivityNamer.GameTypeName)
            wanted = GarminActivityNamer.GameName(activity.Tournament?.Name, text);
        if (wanted is not null && wanted != activity.Notes)
        {
            activity.GarminNamePending = wanted;
            activity.GarminNameManual = true;
        }

        await _db.SaveChangesAsync();
        if (wanted is not null && activity.GarminNamePending == wanted && _garmin is not null) await _garmin.KickNamePushAsync();

        return Ok(await ToDtoAsync(activity));
    }

    // Recompute an activity's lap/track-derived columns. Shared by ReplaceLaps
    // (new laps), the track PUT, UpdateSessionType (a manual re-classify can
    // move an activity into or out of "Game"), and ReclassifyLaps (bulk) so
    // they can't drift. Pure function of (activity, laps, track) - stays static,
    // no _db. Mutates each lap's FieldState and the activity's cached columns;
    // the caller saves. Requires activity.ActivitySessionType to be loaded.
    internal static void ApplyLapDerivedAggregates(Activity activity, List<ActivityLap> laps, ActivityTrack? track)
    {
        // Running: high-speed distance is Garmin's own ACTIVE labelling. The
        // field-state columns don't apply.
        if (activity.Type == ActivityType.Running)
        {
            var activeLaps = laps.Where(l => l.IntensityType == HighSpeedIntensityType).ToList();
            activity.HighSpeedDistanceM = activeLaps.Count > 0 ? activeLaps.Sum(l => l.DistanceM ?? 0) : null;
            return;
        }

        // Ultimate "Game": on/off-field from GPS geometry. Speed alone is
        // proven useless for real ultimate, so a Game with no track just
        // records NoTrack until one arrives.
        if (activity.Type == ActivityType.Ultimate
            && activity.ActivitySessionType?.Name == GameSessionTypeName)
        {
            var samples = track is null ? null : TryDecodeTrack(track.SamplesJson);
            var geometry = samples is null ? null
                : LapFieldClassifier.AnalyseWithLaps(
                    laps, samples, track!.StartEpochMs, warmupRecorded: activity.WarmupRecorded);
            var summary = LapFieldClassifier.Classify(
                laps, geometry, samples, track?.StartEpochMs ?? 0);

            foreach (var lap in laps)
            {
                lap.FieldState = summary.StateByLapIndex.TryGetValue(lap.LapIndex, out var s)
                    ? s : LapFieldState.Unknown;
            }
            activity.OnFieldSeconds = summary.OnFieldSeconds;
            activity.OffFieldSeconds = summary.OffFieldSeconds;
            activity.MixedSeconds = summary.MixedSeconds;
            activity.PointsPlayed = summary.PointsPlayed;
            activity.OnFieldDistanceM = summary.OnFieldDistanceM;
            activity.LivePlaySeconds = summary.LivePlaySeconds;
            activity.LivePlayDistanceM = summary.LivePlayDistanceM;
            activity.RestPeriods = summary.RestPeriods;
            activity.AlternationViolations = summary.AlternationViolations;
            activity.LapClassifierMethod = summary.Method;
            activity.LapClassifierVersion = LapFieldClassifier.Version;
            return;
        }

        // Any other Ultimate session type, or unclassified: clear the columns
        // so an activity re-classified away from Game doesn't strand stale
        // numbers.
        foreach (var lap in laps) lap.FieldState = null;
        activity.OnFieldSeconds = null;
        activity.OffFieldSeconds = null;
        activity.MixedSeconds = null;
        activity.PointsPlayed = null;
        activity.OnFieldDistanceM = null;
        activity.LivePlaySeconds = null;
        activity.LivePlayDistanceM = null;
        activity.RestPeriods = null;
        activity.AlternationViolations = null;
        activity.LapClassifierMethod = null;
        activity.LapClassifierVersion = null;
    }

    // A malformed or partial blob must degrade to NoTrack, never 500 the sync.
    internal static List<TrackSample>? TryDecodeTrack(string json)
    {
        try
        {
            var s = JsonSerializer.Deserialize<TrackSamplesDto>(json, TrackJson);
            if (s?.T is null || s.Lat is null || s.Lon is null || s.Spd is null) return null;
            int n = s.T.Count;
            if (n == 0 || s.Lat.Count != n || s.Lon.Count != n || s.Spd.Count != n) return null;
            var outv = new List<TrackSample>(n);
            for (int i = 0; i < n; i++) outv.Add(new TrackSample(s.T[i], s.Lat[i], s.Lon[i], s.Spd[i]));
            return outv;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static ActivityLapDto ToLapDto(ActivityLap l) => new(
        l.LapIndex, l.IntensityType, l.DistanceM, l.DurationSeconds, l.MovingDurationSeconds,
        l.AvgSpeedMps, l.MaxSpeedMps, l.AvgHeartRate, l.MaxHeartRate, l.FieldState);

    // An ActivityDto built in SQL, for list reads: no entity is materialised,
    // so neither the track blob nor RawJson is ever loaded. The session-type
    // list is filled in separately (see GetAll).
    internal static readonly Expression<Func<Activity, ActivityDto>> ListProjection = a => new ActivityDto(
        a.Id, a.Date, a.Type.ToString(), a.Source.ToString(), a.DurationSeconds, a.DistanceKm, a.Calories, a.AvgHeartRate, a.Notes,
        a.ActivitySessionTypeId, a.ActivitySessionType == null ? null : a.ActivitySessionType.Name,
        a.Laps.Count, a.Laps.Count(l => l.IntensityType == ActivityLap.ActiveIntensityType),
        a.HighSpeedDistanceM == null ? null : a.HighSpeedDistanceM / 1000, a.ConeDistanceM,
        a.OnFieldSeconds, a.OffFieldSeconds, a.MixedSeconds, a.PointsPlayed,
        a.OnFieldDistanceM == null ? null : a.OnFieldDistanceM / 1000,
        a.LivePlaySeconds,
        a.LivePlayDistanceM == null ? null : a.LivePlayDistanceM / 1000,
        a.RestPeriods,
        a.AlternationViolations, a.LapClassifierMethod, a.LapClassifierVersion,
        a.Track == null ? 0 : a.Track.SampleCount,
        a.TournamentId, a.Tournament == null ? null : a.Tournament.Name,
        a.FinalScoreFor, a.FinalScoreAgainst,
        null, a.WarmupRecorded, a.StartTimeLocal, null, null, null, a.Opponent);

    // The DTO's track sample count, without loading the track: the blob is
    // 65-100 KB and only SampleCount (a real column) is needed here. Uses the
    // track when a caller already loaded it for classification.
    private async Task<ActivityDto> ToDtoAsync(Activity a)
    {
        var trackSampleCount = a.Track?.SampleCount
            ?? await _db.ActivityTracks.Where(t => t.ActivityId == a.Id).Select(t => (int?)t.SampleCount).FirstOrDefaultAsync()
            ?? 0;
        return ToDto(a, trackSampleCount);
    }

    private static ActivityDto ToDto(Activity a, int trackSampleCount) => new(
        a.Id, a.Date, a.Type.ToString(), a.Source.ToString(), a.DurationSeconds, a.DistanceKm, a.Calories, a.AvgHeartRate, a.Notes,
        a.ActivitySessionTypeId, a.ActivitySessionType?.Name,
        a.Laps.Count, a.Laps.Count(l => l.IntensityType == ActivityLap.ActiveIntensityType),
        a.HighSpeedDistanceM == null ? null : a.HighSpeedDistanceM / 1000, a.ConeDistanceM,
        a.OnFieldSeconds, a.OffFieldSeconds, a.MixedSeconds, a.PointsPlayed,
        a.OnFieldDistanceM == null ? null : a.OnFieldDistanceM / 1000,
        a.LivePlaySeconds,
        a.LivePlayDistanceM == null ? null : a.LivePlayDistanceM / 1000,
        a.RestPeriods,
        a.AlternationViolations, a.LapClassifierMethod, a.LapClassifierVersion,
        trackSampleCount,
        a.TournamentId, a.Tournament?.Name,
        a.FinalScoreFor, a.FinalScoreAgainst,
        BuildSessionTypeList(a), a.WarmupRecorded, a.StartTimeLocal, a.Reflection, a.GarminNamePending, Opponent: a.Opponent);

    // Primary first, then by SortOrder. Uses the loaded SessionTags when the
    // caller included them; otherwise falls back to the primary nav alone, so
    // an endpoint that only Include'd ActivitySessionType still returns a
    // correct (single-element) list rather than an empty one.
    private static IReadOnlyList<ActivitySessionTypeDto> BuildSessionTypeList(Activity a)
    {
        var types = a.SessionTags
            .Where(t => t.SessionType != null)
            .Select(t => t.SessionType)
            .ToList();
        if (types.Count == 0 && a.ActivitySessionType != null)
            types.Add(a.ActivitySessionType);

        return types
            .OrderByDescending(t => t.Id == a.ActivitySessionTypeId)
            .ThenBy(t => t.SortOrder)
            .Select(t => new ActivitySessionTypeDto(t.Id, t.Name, t.ActivityType.ToString(), t.Family.ToString()))
            .ToList();
    }
}
