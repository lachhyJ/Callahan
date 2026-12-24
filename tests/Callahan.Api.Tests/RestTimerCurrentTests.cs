using System.Collections;
using System.Reflection;
using Callahan.Api.Controllers;
using Callahan.Api.Data;
using Callahan.Api.DTOs;
using Callahan.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;

namespace Callahan.Api.Tests;

// Records whether anything was ever logged. No Vapid config is set up in
// these tests, so PushNotificationService.SendToAllAsync always takes its
// "config missing" early-return path and logs a warning there — a clean,
// already-existing signal for whether a push attempt happened at all,
// without needing a mocking framework.
file sealed class SpyLogger<T> : ILogger<T>
{
    public bool WasCalled { get; private set; }
    public IDisposable BeginScope<TState>(TState state) where TState : notnull => NullScope.Instance;
    public bool IsEnabled(LogLevel logLevel) => true;
    public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) => WasCalled = true;

    private sealed class NullScope : IDisposable
    {
        public static readonly NullScope Instance = new();
        public void Dispose() { }
    }
}

// GET /api/resttimer/current is what the Garmin Connect IQ watch app polls.
// The behaviour that matters: it exposes an absolute EndsAtUtc (so poll
// latency doesn't delay the buzz), returns 204 when nothing is pending, and
// returns the newest timer by scheduling order (not end time) if more than
// one is somehow in flight.
public class RestTimerCurrentTests
{
    // PendingTimers is a private static field on the controller (in-memory
    // state shared across the whole process, by design — see the controller's
    // own comment). Tests run against the same static field, so each test
    // must clear it first or it leaks entries from whichever test ran before it.
    private static void ClearPendingTimers()
    {
        var field = typeof(RestTimerController).GetField("PendingTimers", BindingFlags.NonPublic | BindingFlags.Static)!;
        ((IDictionary)field.GetValue(null)!).Clear();
        typeof(RestTimerController).GetField("Progress", BindingFlags.NonPublic | BindingFlags.Static)!.SetValue(null, null);
        typeof(RestTimerController).GetField("EndedAtUtc", BindingFlags.NonPublic | BindingFlags.Static)!.SetValue(null, null);
        typeof(RestTimerController).GetField("Latest", BindingFlags.NonPublic | BindingFlags.Static)!.SetValue(null, null);
        var changes = typeof(RestTimerController).GetField("WatchChanges", BindingFlags.NonPublic | BindingFlags.Static)!;
        ((IDictionary)changes.GetValue(null)!).Clear();
    }

    private static (RestTimerController Controller, ServiceProvider Services) NewController(ILogger<PushNotificationService>? pushLogger = null, TimeProvider? time = null)
    {
        ClearPendingTimers();

        // A single, already-open connection shared by every AppDbContext this
        // provider hands out — FireAfterDelay resolves its own AppDbContext
        // from a fresh scope (a different process, in production), and a new
        // SqliteConnection() per resolution would give it its own empty,
        // schema-less in-memory database instead of the one EnsureCreated()
        // below actually set up.
        var connection = new SqliteConnection("DataSource=:memory:");
        connection.Open();

        var services = new ServiceCollection();
        services.AddDbContext<AppDbContext>(o => o.UseSqlite(connection));
        services.AddSingleton<PushNotificationService>(_ =>
            new PushNotificationService(new ConfigurationBuilder().Build(), pushLogger ?? NullLogger<PushNotificationService>.Instance));
        var provider = services.BuildServiceProvider();

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            db.Database.OpenConnection();
            db.Database.EnsureCreated();
        }

        var config = new ConfigurationBuilder().Build();
        var controller = new RestTimerController(NullLogger<RestTimerController>.Instance, provider.GetRequiredService<IServiceScopeFactory>(), config, time);
        return (controller, provider);
    }

    private static RestTimerScheduleRequest Request(int durationSeconds, string exercise = "Back Squat", bool suppressPush = false) =>
        new(durationSeconds, exercise, "5", 2, 4, suppressPush);

    private static string Schedule(RestTimerController controller, int seconds) =>
        ((RestTimerScheduleResponse)((OkObjectResult)controller.Schedule(Request(seconds, suppressPush: true)).Result!).Value!).TimerId;

    private static RestTimerFollowResponse Follow(RestTimerController controller, string id) =>
        (RestTimerFollowResponse)((OkObjectResult)controller.Follow(id).Result!).Value!;

    private static RestTimerCurrentResponse Adjusted(RestTimerController controller, string id, int delta) =>
        (RestTimerCurrentResponse)((OkObjectResult)controller.Adjust(id, new(delta)).Result!).Value!;

    [Theory]
    [InlineData(15, 105)]
    [InlineData(-15, 75)]
    [InlineData(-500, 1)]
    public void WatchAdjustMovesTheEndAndTellsThePhone(int delta, int expectedLeft)
    {
        var time = new FakeTimeProvider();
        var (controller, _) = NewController(time: time);
        var id = Schedule(controller, 90);

        var moved = Adjusted(controller, id, delta);

        Assert.NotEqual(id, moved.TimerId);
        Assert.Equal(time.GetUtcNow().AddSeconds(expectedLeft), moved.EndsAtUtc);
        // A rest this close to its end has already left PendingTimers.
        if (expectedLeft > 3)
        {
            var current = (RestTimerCurrentResponse)((OkObjectResult)controller.Current().Result!).Value!;
            Assert.Equal(moved.TimerId, current.TimerId);
        }
        Assert.Equal(new RestTimerFollowResponse("moved", moved.TimerId, expectedLeft), Follow(controller, id));
        Assert.Equal("unchanged", Follow(controller, moved.TimerId).State);
    }

    // The server drops a timer from PendingTimers a few seconds before it ends.
    [Fact]
    public async Task WatchCanStillAdjustInTheLastSecondsButNotAfterTheEnd()
    {
        var time = new FakeTimeProvider();
        var (controller, _) = NewController(time: time);
        var id = Schedule(controller, 60);
        time.Advance(TimeSpan.FromSeconds(58));
        await controller.LastFire!;
        Assert.IsType<NoContentResult>(controller.Current().Result);

        var moved = Adjusted(controller, id, 15);
        Assert.Equal(time.GetUtcNow().AddSeconds(17), moved.EndsAtUtc);

        time.Advance(TimeSpan.FromSeconds(18));
        Assert.IsType<NotFoundResult>(controller.Adjust(moved.TimerId, new(15)).Result);
    }

    [Fact]
    public void FollowChasesSeveralAdjustmentsAndThenASkip()
    {
        var (controller, _) = NewController(time: new FakeTimeProvider());
        var id = Schedule(controller, 90);
        var second = Adjusted(controller, id, 15).TimerId;
        var third = Adjusted(controller, second, 15).TimerId;
        Assert.Equal(new RestTimerFollowResponse("moved", third, 120), Follow(controller, id));

        Assert.IsType<OkResult>(controller.Skip(third));

        Assert.Equal("skipped", Follow(controller, id).State);
        Assert.IsType<NoContentResult>(controller.Current().Result);
    }

    // A timer the phone has already replaced or cancelled is not the watch's to move.
    [Fact]
    public void StaleWatchActionsAreRefusedAndThePhonesNewRestWins()
    {
        var (controller, _) = NewController(time: new FakeTimeProvider());
        var old = Schedule(controller, 90);
        controller.Skip(old);
        var newer = Schedule(controller, 60);

        Assert.IsType<NotFoundResult>(controller.Adjust(old, new(15)).Result);
        Assert.IsType<NotFoundResult>(controller.Skip(old));
        Assert.Equal("unchanged", Follow(controller, old).State);

        controller.Cancel(newer);
        Assert.IsType<NotFoundResult>(controller.Adjust(newer, new(15)).Result);
        Assert.Equal("unchanged", Follow(controller, newer).State);
    }

    [Fact]
    public void ReturnsNoContentWhenNothingIsPending()
    {
        var (controller, _) = NewController();

        var result = controller.Current();

        Assert.IsType<NoContentResult>(result.Result);
    }

    [Fact]
    public void ReturnsTheScheduledTimerWithEndsAtUtcWithinTolerance()
    {
        var (controller, _) = NewController();
        var before = DateTimeOffset.UtcNow;

        controller.Schedule(Request(90));
        var result = controller.Current();

        var ok = Assert.IsType<OkObjectResult>(result.Result);
        var body = Assert.IsType<RestTimerCurrentResponse>(ok.Value);
        Assert.InRange(body.EndsAtUtc, before.AddSeconds(90), before.AddSeconds(92));
        Assert.Equal("Back Squat", body.ExerciseName);
        Assert.Equal("5", body.TargetReps);
        Assert.Equal(2, body.NextSetNumber);
        Assert.Equal(4, body.TotalSets);
    }

    [Fact]
    public void AcceptsAOneSecondRescheduleButNotZero()
    {
        // A -15s with under 15s left reschedules a rest ending almost at once;
        // refusing it left the watch with nothing to poll.
        var (controller, _) = NewController();

        Assert.IsNotType<BadRequestObjectResult>(controller.Schedule(Request(1)).Result);
        Assert.IsType<BadRequestObjectResult>(controller.Schedule(Request(0)).Result);
    }

    [Fact]
    public void EchoesNextSetLoadAndDoneLabel()
    {
        var (controller, _) = NewController();

        controller.Schedule(new RestTimerScheduleRequest(90, "Back Squat", "5", 6, 5, TargetWeight: "100 kg", EnteredReps: "5", DoneLabel: "Finisher?"));
        var result = controller.Current();

        var ok = Assert.IsType<OkObjectResult>(result.Result);
        var body = Assert.IsType<RestTimerCurrentResponse>(ok.Value);
        Assert.Equal("100 kg", body.TargetWeight);
        Assert.Equal("5", body.EnteredReps);
        Assert.Equal("Finisher?", body.DoneLabel);
    }

    [Fact]
    public void OmittedNextSetFieldsComeBackEmptyNotNull()
    {
        // An older phone build won't send the new fields; the watch reads
        // them as strings, so null would crash its parser.
        var (controller, _) = NewController();

        controller.Schedule(Request(90));
        var body = Assert.IsType<RestTimerCurrentResponse>(Assert.IsType<OkObjectResult>(controller.Current().Result).Value);

        Assert.Equal("", body.TargetWeight);
        Assert.Equal("", body.EnteredReps);
        Assert.Equal("", body.DoneLabel);
    }

    [Fact]
    public void BreatherFlagRidesTheRestAndDefaultsOff()
    {
        // The flag says the set the rest leads to is per-side work. A phone build
        // from before it sends nothing, which must read as "no breather here".
        var (controller, _) = NewController();

        controller.Schedule(Request(90));
        var plain = Assert.IsType<RestTimerCurrentResponse>(Assert.IsType<OkObjectResult>(controller.Current().Result).Value);
        controller.Schedule(new RestTimerScheduleRequest(90, "Split Squat", "8/leg", 2, 3, Breather: true));
        var flagged = Assert.IsType<RestTimerCurrentResponse>(Assert.IsType<OkObjectResult>(controller.Current().Result).Value);

        Assert.False(plain.Breather);
        Assert.True(flagged.Breather);
    }

    [Fact]
    public void BreatherFlagSurvivesAnAdjust()
    {
        var (controller, _) = NewController();

        var id = ((RestTimerScheduleResponse)((OkObjectResult)controller.Schedule(
            new RestTimerScheduleRequest(90, "Split Squat", "8/leg", 2, 3, Breather: true)).Result!).Value!).TimerId;

        Assert.True(Adjusted(controller, id, 15).Breather);
    }

    [Fact]
    public void BreatherFlagRidesTheProgressSlot()
    {
        var (controller, _) = NewController();

        controller.SetProgress(new RestProgressRequest("Split Squat", "8/leg", 2, 3, Breather: true));
        var flagged = Assert.IsType<RestProgressResponse>(Assert.IsType<OkObjectResult>(controller.Current().Result).Value);
        controller.SetProgress(Progress());
        var plain = Assert.IsType<RestProgressResponse>(Assert.IsType<OkObjectResult>(controller.Current().Result).Value);

        Assert.True(flagged.Breather);
        Assert.False(plain.Breather);
    }

    private static RestProgressRequest Progress(string exercise = "Calf Raise") =>
        new(exercise, "12", 1, 3, "40 kg", "12");

    [Fact]
    public void ReturnsTheProgressSlotWhenNoRestIsPending()
    {
        var (controller, _) = NewController();

        controller.SetProgress(Progress());
        var ok = Assert.IsType<OkObjectResult>(controller.Current().Result);
        var body = Assert.IsType<RestProgressResponse>(ok.Value);

        Assert.Equal("Calf Raise", body.ExerciseName);
        Assert.Equal("40 kg", body.TargetWeight);
        Assert.Equal("12", body.EnteredReps);
        Assert.Equal(1, body.NextSetNumber);
        Assert.Equal(3, body.TotalSets);
        Assert.NotEmpty(body.ProgressId);
    }

    [Fact]
    public void EachProgressPushGetsANewId()
    {
        var (controller, _) = NewController();

        controller.SetProgress(Progress());
        var first = Assert.IsType<RestProgressResponse>(Assert.IsType<OkObjectResult>(controller.Current().Result).Value);
        controller.SetProgress(Progress());
        var second = Assert.IsType<RestProgressResponse>(Assert.IsType<OkObjectResult>(controller.Current().Result).Value);

        Assert.NotEqual(first.ProgressId, second.ProgressId);
    }

    [Fact]
    public void APendingRestWinsOverTheProgressSlot()
    {
        var (controller, _) = NewController();

        controller.SetProgress(Progress("Pull-up"));
        controller.Schedule(Request(90, "Back Squat"));
        // Schedule after progress clears it; push again to prove precedence,
        // not just clearing.
        controller.SetProgress(Progress("Pull-up"));

        var ok = Assert.IsType<OkObjectResult>(controller.Current().Result);
        Assert.IsType<RestTimerCurrentResponse>(ok.Value);
    }

    [Fact]
    public void ScheduleClearsTheProgressSlot()
    {
        // A skipped rest must read as 204 (the watch's skip signal), not as
        // stale progress from before the rest started.
        var (controller, _) = NewController();

        controller.SetProgress(Progress());
        var scheduled = Assert.IsType<RestTimerScheduleResponse>(Assert.IsType<OkObjectResult>(controller.Schedule(Request(90)).Result).Value);
        controller.Cancel(scheduled.TimerId);

        Assert.IsType<NoContentResult>(controller.Current().Result);
    }

    private static bool SaysEnded(RestTimerController controller) =>
        controller.Current().Result is OkObjectResult { Value: RestEndedResponse { Ended: true } };

    // Saved or discarded on the phone: the watch drops the set it is showing,
    // which a 204 can't ask for.
    [Fact]
    public void ClearingAtTheEndOfAWorkoutSaysItEndedUntilTheTtl()
    {
        var time = new FakeTimeProvider();
        var (controller, _) = NewController(time: time);

        controller.SetProgress(Progress());
        controller.ClearProgress();
        Assert.True(SaysEnded(controller));

        time.Advance(TimeSpan.FromHours(3.1));
        Assert.IsType<NoContentResult>(controller.Current().Result);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void TheNextWorkoutReplacesTheEndedAnswer(bool startsARest)
    {
        var (controller, _) = NewController(time: new FakeTimeProvider());
        controller.ClearProgress();

        if (startsARest)
        {
            controller.Cancel(Schedule(controller, 90));
            // A skipped rest is still the plain 204 the watch reads as a skip.
            Assert.IsType<NoContentResult>(controller.Current().Result);
        }
        else
        {
            controller.SetProgress(Progress());
            Assert.IsType<RestProgressResponse>(Assert.IsType<OkObjectResult>(controller.Current().Result).Value);
        }
    }

    // An empty 200 is a parse error to the web client, so these answer 204.
    [Fact]
    public void EndpointsWithNothingToSayAnswerNoContent()
    {
        var (controller, _) = NewController(time: new FakeTimeProvider());

        Assert.IsType<NoContentResult>(controller.SetProgress(Progress()));
        Assert.IsType<NoContentResult>(controller.ClearProgress());
        Assert.IsType<NoContentResult>(controller.Cancel(Schedule(controller, 90)));
    }

    // The end of a rest is also a 204, and the watch must keep its set then.
    [Fact]
    public async Task ARestRunningOutIsNotAnEndedWorkout()
    {
        var time = new FakeTimeProvider();
        var (controller, _) = NewController(time: time);
        Schedule(controller, 60);

        time.Advance(TimeSpan.FromSeconds(61));
        await controller.LastFire!;

        Assert.IsType<NoContentResult>(controller.Current().Result);
    }

    [Fact]
    public void ProgressExpiresAfterTheTtl()
    {
        var time = new FakeTimeProvider();
        var (controller, _) = NewController(time: time);

        controller.SetProgress(Progress());
        time.Advance(TimeSpan.FromHours(2.9));
        Assert.IsType<OkObjectResult>(controller.Current().Result);

        time.Advance(TimeSpan.FromHours(0.2));
        Assert.IsType<NoContentResult>(controller.Current().Result);
    }

    [Fact]
    public void OmittedProgressFieldsComeBackEmptyNotNull()
    {
        var (controller, _) = NewController();

        controller.SetProgress(new RestProgressRequest("Plank", "30s", 1, 3));
        var body = Assert.IsType<RestProgressResponse>(Assert.IsType<OkObjectResult>(controller.Current().Result).Value);

        Assert.Equal("", body.TargetWeight);
        Assert.Equal("", body.EnteredReps);
        Assert.Equal("", body.DoneLabel);
    }

    [Fact]
    public void ReturnsNoContentAfterCancel()
    {
        var (controller, _) = NewController();

        var scheduled = controller.Schedule(Request(90));
        var ok = Assert.IsType<OkObjectResult>(scheduled.Result);
        var timerId = Assert.IsType<RestTimerScheduleResponse>(ok.Value).TimerId;

        controller.Cancel(timerId);
        var result = controller.Current();

        Assert.IsType<NoContentResult>(result.Result);
    }

    [Fact]
    public void ReturnsTheNewestWhenTwoAreScheduledBackToBack()
    {
        var (controller, _) = NewController();

        // A 60s timer scheduled after a 180s one ends first — EndsAtUtc must
        // not be used as the ordering key, only ScheduledAtUtc.
        controller.Schedule(Request(180, "Deadlift"));
        controller.Schedule(Request(60, "Bench Press"));

        var result = controller.Current();

        var ok = Assert.IsType<OkObjectResult>(result.Result);
        var body = Assert.IsType<RestTimerCurrentResponse>(ok.Value);
        Assert.Equal("Bench Press", body.ExerciseName);
    }

    [Fact]
    public void EndsAtUtcReflectsTheFullDurationNotDurationMinusLeadIn()
    {
        var (controller, _) = NewController();
        var before = DateTimeOffset.UtcNow;

        // Default PushLeadSeconds is 3 — if EndsAtUtc were computed as
        // duration - leadIn, this would land ~3s short of +90s.
        controller.Schedule(Request(90));
        var result = controller.Current();

        var ok = Assert.IsType<OkObjectResult>(result.Result);
        var body = Assert.IsType<RestTimerCurrentResponse>(ok.Value);
        Assert.True(body.EndsAtUtc >= before.AddSeconds(90));
    }

    [Fact]
    public void ServerNowUtcIsTheCurrentTimeNotTheScheduleTime()
    {
        var (controller, _) = NewController();

        controller.Schedule(Request(90));
        var before = DateTimeOffset.UtcNow;
        var result = controller.Current();
        var after = DateTimeOffset.UtcNow;

        var ok = Assert.IsType<OkObjectResult>(result.Result);
        var body = Assert.IsType<RestTimerCurrentResponse>(ok.Value);
        Assert.InRange(body.ServerNowUtc, before, after);
    }

    [Fact]
    public void SuppressedTimerIsStillPollableBeforeItFires()
    {
        // The whole point of suppressPush (native callers) is that the
        // Garmin watch can still poll a suppressed timer — only the push
        // notification itself is skipped, not the scheduling.
        var (controller, _) = NewController();

        controller.Schedule(Request(90, suppressPush: true));
        var result = controller.Current();

        Assert.IsType<OkObjectResult>(result.Result);
    }

    // Both fire tests run on a fake clock and await the fire task itself, so
    // "no push" means the timer fired and skipped it - not that it hadn't
    // fired yet when the assertion ran.
    [Fact]
    public async Task SuppressPushSkipsTheActualPushSendAtFireTime()
    {
        var pushLogger = new SpyLogger<PushNotificationService>();
        var time = new FakeTimeProvider();
        var (controller, _) = NewController(pushLogger, time);

        // MinDurationSeconds (5) minus the default 3s PushLeadSeconds fires
        // FireAfterDelay's post-delay code at 2s.
        controller.Schedule(Request(5, suppressPush: true));
        time.Advance(TimeSpan.FromSeconds(2));
        await controller.LastFire!;

        Assert.True(controller.LastFire!.IsCompletedSuccessfully);
        Assert.IsType<NoContentResult>(controller.Current().Result);
        Assert.False(pushLogger.WasCalled);
    }

    [Fact]
    public async Task NonSuppressedTimerStillAttemptsThePushSend()
    {
        var pushLogger = new SpyLogger<PushNotificationService>();
        var time = new FakeTimeProvider();
        var (controller, _) = NewController(pushLogger, time);

        controller.Schedule(Request(5, suppressPush: false));
        time.Advance(TimeSpan.FromSeconds(2));
        await controller.LastFire!;

        // No Vapid config in tests, so this is SendToAllAsync's "config
        // missing" early-return warning — proof the send was attempted at
        // all, which is exactly what the suppressed case above must NOT do.
        Assert.True(pushLogger.WasCalled);
    }
}

public class RestTimerPushBodyTests
{
    [Theory]
    [InlineData("5", "5 reps · Set 2/3 · Plank")]
    [InlineData("8-10", "8-10 reps · Set 2/3 · Plank")]
    [InlineData("8/side", "8/side reps · Set 2/3 · Plank")]
    [InlineData("30 secs/side", "30 secs/side · Set 2/3 · Plank")]
    [InlineData("", "Set 2/3 · Plank")]
    public void Body_omits_or_adapts_the_rep_target(string target, string expected) =>
        Assert.Equal(expected, Callahan.Api.Controllers.RestTimerController.PushBody(target, 2, 3, "Plank"));

    // 2 warmups before 4 working sets: the exercise has 6 rows, warmups first.
    [Theory]
    [InlineData(1, "Warmup 1/2 · Squat")]
    [InlineData(2, "Warmup 2/2 · Squat")]
    [InlineData(3, "Set 1/4 · Squat")]
    [InlineData(6, "Set 4/4 · Squat")]
    public void Body_counts_warmups_apart_from_working_sets(int next, string expected) =>
        Assert.Equal(expected, Callahan.Api.Controllers.RestTimerController.PushBody("", next, 6, "Squat", 2));
}
