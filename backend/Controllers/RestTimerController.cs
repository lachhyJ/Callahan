using System.Collections.Concurrent;
using Callahan.Api.Data;
using Callahan.Api.DTOs;
using Callahan.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/[controller]")]
public class RestTimerController : ControllerBase
{
    private sealed record PendingTimer(
        CancellationTokenSource Cts,
        DateTimeOffset ScheduledAtUtc,
        DateTimeOffset EndsAtUtc,
        RestTimerScheduleRequest Request);

    // In-memory only — acceptable for a single-instance personal app. A pending
    // timer is lost if the container restarts mid-rest, which is rare and low
    // stakes (worst case: one missed alert).
    private static readonly ConcurrentDictionary<string, PendingTimer> PendingTimers = new();

    private sealed record ProgressSlot(string Id, DateTimeOffset UpdatedAtUtc, RestProgressRequest Request);

    // Latest-wins, in-memory, like PendingTimers: one user, and losing it on a
    // restart only means the watch shows its last rest until the next tick.
    private static ProgressSlot? Progress;
    // When the phone saved or discarded the workout, until it sends anything
    // newer. A bare 204 can't say that: the watch also gets one between a rest
    // ending and the next tick, with the set still to be done.
    private static DateTimeOffset? EndedAtUtc;
    private static readonly object ProgressLock = new();

    // The newest rest, kept after FireAfterDelay drops it from PendingTimers
    // ~PushLeadSeconds early, so a +15s from the watch at 0:02 still lands.
    private sealed record LatestRest(string Id, DateTimeOffset EndsAtUtc, RestTimerScheduleRequest Request);
    private static LatestRest? Latest;

    // What the watch did to each timer id: replaced it (NewId) or skipped it
    // (null). The phone runs its own countdown and asks about the id it holds.
    // Cleared whenever the phone schedules, because its newer rest wins.
    private static readonly Dictionary<string, string?> WatchChanges = new();
    private static readonly object WatchLock = new();

    private readonly ILogger<RestTimerController> _logger;
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly double _pushLeadSeconds;
    private readonly double _progressTtlSeconds;
    private readonly TimeProvider _time;

    public RestTimerController(ILogger<RestTimerController> logger, IServiceScopeFactory scopeFactory, IConfiguration config, TimeProvider? time = null)
    {
        _logger = logger;
        _scopeFactory = scopeFactory;
        _pushLeadSeconds = config.GetValue("RestTimer:PushLeadSeconds", 3.0);
        // Safety net for an abandoned workout; finishing or discarding one
        // clears the slot explicitly. Long enough that a no-rest stretch of a
        // superset never expires mid-session.
        _progressTtlSeconds = config.GetValue("RestTimer:ProgressTtlSeconds", 3 * 3600.0);
        _time = time ?? TimeProvider.System;
    }

    // The fire-and-forget task for the most recent Schedule call, so tests can
    // await it after advancing a fake clock instead of sleeping for real.
    internal Task? LastFire { get; private set; }

    // A rest timer is minutes, not hours. Unbounded, a negative duration made
    // Math.Clamp below throw (max < min) inside a fire-and-forget task where
    // nothing observes it, and a huge one parked a CancellationTokenSource in
    // the static dictionary indefinitely.
    //
    // The floor is 1s, not more: a -15s from the phone or the Live Activity with
    // under 15s left legitimately reschedules a rest that ends almost at once,
    // and a higher floor answered that with a 400 after the old timer was
    // already cancelled, leaving the watch with nothing to poll.
    private const int MinDurationSeconds = 1;
    private const int MaxDurationSeconds = 3600;

    [HttpPost("schedule")]
    public ActionResult<RestTimerScheduleResponse> Schedule(RestTimerScheduleRequest request)
    {
        if (request.DurationSeconds < MinDurationSeconds || request.DurationSeconds > MaxDurationSeconds)
        {
            return BadRequest(new { error = $"DurationSeconds must be between {MinDurationSeconds} and {MaxDurationSeconds}." });
        }

        lock (WatchLock)
        {
            WatchChanges.Clear();
            var timerId = Start(request, _time.GetUtcNow().AddSeconds(request.DurationSeconds));
            return Ok(new RestTimerScheduleResponse(timerId));
        }
    }

    private string Start(RestTimerScheduleRequest request, DateTimeOffset endsAtUtc)
    {
        var timerId = Guid.NewGuid().ToString("N");
        var cts = new CancellationTokenSource();
        var scheduledAtUtc = _time.GetUtcNow();
        PendingTimers[timerId] = new PendingTimer(cts, scheduledAtUtc, endsAtUtc, request);
        Latest = new LatestRest(timerId, endsAtUtc, request);
        // A rest supersedes the slot: its own descriptor already says what is
        // next, and leaving the slot would make a skipped rest read as progress
        // instead of the 204 the watch uses to spot a skip.
        ClearProgressSlot();

        LastFire = FireAfterDelay(timerId, (endsAtUtc - scheduledAtUtc).TotalSeconds, request.ExerciseName, request.TargetReps, request.NextSetNumber, request.TotalSets, request.WarmupSets, request.SuppressPush, cts.Token);
        return timerId;
    }

    private static void Stop(string timerId)
    {
        if (PendingTimers.TryRemove(timerId, out var timer))
        {
            timer.Cts.Cancel();
        }
    }

    // The watch's +15s / -15s. Answers with the replacement timer, in the same
    // shape as Current, so the watch need not wait for its next poll. 404 when
    // the rest it names is no longer the running one.
    [HttpPost("adjust/{timerId}")]
    [AllowWatchToken]
    public ActionResult<RestTimerCurrentResponse> Adjust(string timerId, RestTimerAdjustRequest request)
    {
        if (Math.Abs(request.DeltaSeconds) > MaxDurationSeconds)
        {
            return BadRequest(new { error = $"DeltaSeconds must be within {MaxDurationSeconds}." });
        }

        lock (WatchLock)
        {
            var now = _time.GetUtcNow();
            if (Latest is not { } rest || rest.Id != timerId || rest.EndsAtUtc <= now)
            {
                return NotFound();
            }

            var endsAtUtc = rest.EndsAtUtc.AddSeconds(request.DeltaSeconds);
            if (endsAtUtc < now.AddSeconds(MinDurationSeconds)) endsAtUtc = now.AddSeconds(MinDurationSeconds);
            if (endsAtUtc > now.AddSeconds(MaxDurationSeconds)) endsAtUtc = now.AddSeconds(MaxDurationSeconds);
            Stop(timerId);
            var newId = Start(rest.Request, endsAtUtc);
            WatchChanges[timerId] = newId;
            return Ok(Describe(newId, endsAtUtc, rest.Request));
        }
    }

    // The watch's skip. Recorded so the phone can tell it from a rest that
    // merely finished.
    [HttpPost("skip/{timerId}")]
    [AllowWatchToken]
    public IActionResult Skip(string timerId)
    {
        lock (WatchLock)
        {
            if (Latest is not { } rest || rest.Id != timerId)
            {
                return NotFound();
            }

            Stop(timerId);
            Latest = null;
            WatchChanges[timerId] = null;
            return Ok();
        }
    }

    // The phone's question, every couple of seconds while it counts a rest down:
    // has the watch moved or skipped the timer I hold? Time left is sent rather
    // than an end time so the two clocks need not agree.
    [HttpGet("follow/{timerId}")]
    public ActionResult<RestTimerFollowResponse> Follow(string timerId)
    {
        lock (WatchLock)
        {
            var id = timerId;
            while (WatchChanges.TryGetValue(id, out var next))
            {
                if (next is null) return Ok(new RestTimerFollowResponse("skipped"));
                id = next;
            }

            if (id == timerId || Latest is not { } rest || rest.Id != id)
            {
                return Ok(new RestTimerFollowResponse("unchanged"));
            }

            var remaining = Math.Max(0, (rest.EndsAtUtc - _time.GetUtcNow()).TotalSeconds);
            return Ok(new RestTimerFollowResponse("moved", id, remaining));
        }
    }

    [HttpPost("cancel/{timerId}")]
    public IActionResult Cancel(string timerId)
    {
        lock (WatchLock)
        {
            Stop(timerId);
            if (Latest?.Id == timerId) Latest = null;
        }

        return NoContent();
    }

    [HttpPost("progress")]
    public IActionResult SetProgress(RestProgressRequest request)
    {
        lock (ProgressLock)
        {
            Progress = new ProgressSlot(Guid.NewGuid().ToString("N"), _time.GetUtcNow(), request);
            EndedAtUtc = null;
        }

        return NoContent();
    }

    // The workout was saved or discarded.
    [HttpPost("progress/clear")]
    public IActionResult ClearProgress()
    {
        lock (ProgressLock)
        {
            Progress = null;
            EndedAtUtc = _time.GetUtcNow();
        }

        return NoContent();
    }

    private static void ClearProgressSlot()
    {
        lock (ProgressLock)
        {
            Progress = null;
            EndedAtUtc = null;
        }
    }

    // Returns the most-recently-scheduled pending timer, for the Garmin watch app
    // to poll. There should only ever be one entry (the phone cancels before it
    // reschedules), but that invariant isn't enforced anywhere, so order by
    // ScheduledAtUtc — not EndsAtUtc, which isn't a proxy for scheduling order —
    // rather than assume it.
    //
    // A timer disappears from PendingTimers ~PushLeadSeconds before it actually
    // ends (see FireAfterDelay's finally). A 204 here means "no timer scheduled",
    // not "the last-seen timer finished" — callers that have already seen a
    // TimerId should keep counting down locally rather than treat a later 204 as
    // a cancellation.
    //
    // With no timer pending, a held progress slot comes back instead (200,
    // RestProgressResponse); a pending timer always wins over it. With neither,
    // a workout that has just ended says so (200, RestEndedResponse).
    [HttpGet("current")]
    [AllowWatchToken]
    public ActionResult<object> Current()
    {
        var newest = PendingTimers
            .OrderByDescending(kvp => kvp.Value.ScheduledAtUtc)
            .Select(kvp => (TimerId: kvp.Key, Timer: kvp.Value))
            .FirstOrDefault();

        if (newest.Timer is null)
        {
            if (CurrentProgress() is { } progress) return Ok(progress);
            return WorkoutEnded() ? Ok(new RestEndedResponse(true)) : NoContent();
        }

        return Ok(Describe(newest.TimerId, newest.Timer.EndsAtUtc, newest.Timer.Request));
    }

    private RestTimerCurrentResponse Describe(string timerId, DateTimeOffset endsAtUtc, RestTimerScheduleRequest request) => new(
        timerId,
        endsAtUtc,
        request.ExerciseName,
        request.TargetReps,
        request.NextSetNumber,
        request.TotalSets,
        _time.GetUtcNow(),
        request.TargetWeight ?? "",
        request.EnteredReps ?? "",
        request.DoneLabel ?? "",
        request.WarmupSets,
        request.Breather);

    private RestProgressResponse? CurrentProgress()
    {
        ProgressSlot? slot;
        lock (ProgressLock)
        {
            slot = Progress;
        }

        var now = _time.GetUtcNow();
        if (slot is null || (now - slot.UpdatedAtUtc).TotalSeconds > _progressTtlSeconds)
        {
            return null;
        }

        var r = slot.Request;
        return new RestProgressResponse(
            slot.Id, r.ExerciseName, r.TargetReps, r.NextSetNumber, r.TotalSets, now,
            r.TargetWeight ?? "", r.EnteredReps ?? "", r.DoneLabel ?? "", r.WarmupSets, r.Breather);
    }

    private bool WorkoutEnded()
    {
        DateTimeOffset? ended;
        lock (ProgressLock)
        {
            ended = EndedAtUtc;
        }

        return ended is { } at && (_time.GetUtcNow() - at).TotalSeconds <= _progressTtlSeconds;
    }

    private async Task FireAfterDelay(string timerId, double durationSeconds, string exerciseName, string targetReps, int nextSetNumber, int totalSets, int warmupSets, bool suppressPush, CancellationToken token)
    {
        try
        {
            // Fire the send early enough that the server → push service → APNs →
            // device hop lands close to when the clock actually hits zero, rather
            // than starting that hop only after the rest period has already ended.
            var leadIn = Math.Clamp(_pushLeadSeconds, 0, durationSeconds);
            await Task.Delay(TimeSpan.FromSeconds(durationSeconds - leadIn), _time, token);
        }
        catch (TaskCanceledException)
        {
            return;
        }
        finally
        {
            PendingTimers.TryRemove(timerId, out _);
        }

        // Native callers already alert locally on the device clock (see
        // ActiveWorkoutPage.jsx's startRestTimer) and only schedule here so
        // the Garmin watch app has something to poll — a push on top
        // of that would double the alert.
        if (suppressPush)
        {
            return;
        }

        try
        {
            // Use a fresh scope — the request that started this delay has long since
            // ended, so HttpContext/its RequestServices are no longer valid here.
            using var scope = _scopeFactory.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var pushService = scope.ServiceProvider.GetRequiredService<PushNotificationService>();
            var subscriptions = await db.PushSubscriptions.ToListAsync();

            await pushService.SendToAllAsync(subscriptions, "Rest over", PushBody(targetReps, nextSetNumber, totalSets, exerciseName, warmupSets));
        }
        catch (Exception ex)
        {
            // This whole method runs fire-and-forget with nothing else observing it —
            // an uncaught exception here would just vanish with zero trace otherwise.
            _logger.LogError(ex, "Rest timer {TimerId} failed to send push notifications", timerId);
        }
    }

    // A timed hold has no rep target (the field arrives empty), and a template
    // target can already be prose ("30 secs/side"), so "reps" is only appended to
    // a plain count or range.
    //
    // Warmups are counted apart from working sets: with 2 warmups before 4
    // working sets, overall set 1 reads "Warmup 1/2" and overall set 3 "Set 1/4".
    internal static string PushBody(string targetReps, int nextSetNumber, int totalSets, string exerciseName, int warmupSets = 0)
    {
        var target = targetReps.Trim();
        var lead = target.Length == 0 ? "" : System.Text.RegularExpressions.Regex.IsMatch(target, @"^\d+(-\d+)?(/side)?$") ? $"{target} reps · " : $"{target} · ";
        var position = nextSetNumber <= warmupSets
            ? $"Warmup {nextSetNumber}/{warmupSets}"
            : $"Set {nextSetNumber - warmupSets}/{totalSets - warmupSets}";
        return $"{lead}{position} · {exerciseName}";
    }
}
