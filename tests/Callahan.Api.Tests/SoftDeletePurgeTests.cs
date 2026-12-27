using System.Threading.Channels;
using Callahan.Api.Controllers;
using Callahan.Api.Data;
using Callahan.Api.DTOs;
using Callahan.Api.Models;
using Callahan.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;

namespace Callahan.Api.Tests;

// Expired soft-deleted rows are removed by the daily sweep and by nothing else.
// Until it runs they must already look gone: not listed as deleted, not restorable.
public class SoftDeletePurgeTests
{
    // One live, one recoverable and one expired row of each kind. Every session
    // has a set and a note, every activity a lap.
    private sealed record Rows(int Live, int Recent, int Expired);

    private static async Task<(Rows Sessions, Rows Activities, Rows Quotes)> SeedAsync(
        AppDbContext db, DateTime now, TimeSpan margin)
    {
        // `margin` either side of the seven-day edge.
        DateTime?[] stamps = [null, now.AddDays(-7) + margin, now.AddDays(-7) - margin];
        var exercise = new Exercise { Name = "Probe", Category = ExerciseCategory.Push };
        db.Exercises.Add(exercise);
        await db.SaveChangesAsync();

        var sessions = stamps.Select(d => new WorkoutSession { Date = new DateOnly(2026, 8, 1), DeletedAt = d }).ToList();
        var activities = stamps.Select(d => new Activity
        {
            Date = new DateOnly(2026, 8, 1), Type = ActivityType.Running, DeletedAt = d,
            Laps = [new ActivityLap { LapIndex = 1 }],
        }).ToList();
        var quotes = stamps.Select((d, i) => new Quote { Text = $"Quote {i}", CreatedAt = now.AddDays(-30), DeletedAt = d }).ToList();
        db.AddRange(sessions);
        db.AddRange(activities);
        db.AddRange(quotes);
        await db.SaveChangesAsync();

        foreach (var s in sessions)
        {
            db.ExerciseSets.Add(new ExerciseSet { WorkoutSessionId = s.Id, ExerciseId = exercise.Id, Reps = 8, WeightKg = 100m });
            db.ExerciseNotes.Add(new ExerciseNote { WorkoutSessionId = s.Id, ExerciseId = exercise.Id, Notes = "note" });
        }
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        return (new(sessions[0].Id, sessions[1].Id, sessions[2].Id),
            new(activities[0].Id, activities[1].Id, activities[2].Id),
            new(quotes[0].Id, quotes[1].Id, quotes[2].Id));
    }

    private static T Body<T>(ActionResult<T> result) =>
        Assert.IsType<T>(Assert.IsType<OkObjectResult>(result.Result).Value);

    [Fact]
    public async Task ReadsDeleteNothing()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var (_, activities, _) = await SeedAsync(db, DateTime.UtcNow, TimeSpan.FromHours(1));

        await new WorkoutSessionsController(db).GetAll();
        await new WorkoutSessionsController(db).GetDeleted();
        await new ActivitiesController(db).GetAll();
        await new ActivitiesController(db).GetById(activities.Live);
        await new ActivitiesController(db).GetDeleted();
        await new QuotesController(db).GetAll();

        Assert.Equal(3, await db.WorkoutSessions.IgnoreQueryFilters().CountAsync());
        Assert.Equal(3, await db.Activities.IgnoreQueryFilters().CountAsync());
        Assert.Equal(3, await db.Quotes.IgnoreQueryFilters().CountAsync());
    }

    [Fact]
    public async Task AnExpiredRowIsNeitherListedNorRestorableBeforeTheSweep()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var (sessions, activities, quotes) = await SeedAsync(db, DateTime.UtcNow, TimeSpan.FromHours(1));

        Assert.Equal(sessions.Recent, Assert.Single(Body(await new WorkoutSessionsController(db).GetDeleted())).Id);
        Assert.Equal(activities.Recent, Assert.Single(Body(await new ActivitiesController(db).GetDeleted())).Id);

        Assert.IsType<NotFoundResult>((await new WorkoutSessionsController(db).Restore(sessions.Expired)).Result);
        Assert.IsType<NotFoundResult>((await new ActivitiesController(db).Restore(activities.Expired)).Result);
        Assert.IsType<NotFoundResult>((await new QuotesController(db).Restore(quotes.Expired)).Result);

        Body(await new WorkoutSessionsController(db).Restore(sessions.Recent));
        Body(await new ActivitiesController(db).Restore(activities.Recent));
        Body(await new QuotesController(db).Restore(quotes.Recent));
    }

    [Fact]
    public async Task TheSweepRemovesOnlyExpiredRows_WithWhatHangsOffThem()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        // Far from the real date, so the sweep can only pass by using its clock.
        var time = new FakeTimeProvider(new DateTimeOffset(2030, 1, 10, 0, 0, 0, TimeSpan.Zero));
        var (sessions, activities, quotes) = await SeedAsync(db, time.GetUtcNow().UtcDateTime, TimeSpan.FromSeconds(1));

        Assert.Equal(3, await new SoftDeletePurger(db, time).PurgeAsync());

        int[] keptSessions = [sessions.Live, sessions.Recent];
        int[] keptActivities = [activities.Live, activities.Recent];
        Assert.Equal(keptSessions, await db.WorkoutSessions.IgnoreQueryFilters().Select(s => s.Id).Order().ToArrayAsync());
        Assert.Equal(keptSessions, await db.ExerciseSets.IgnoreQueryFilters().Select(s => s.WorkoutSessionId).Order().ToArrayAsync());
        Assert.Equal(keptSessions, await db.ExerciseNotes.IgnoreQueryFilters().Select(n => n.WorkoutSessionId).Order().ToArrayAsync());
        Assert.Equal(keptActivities, await db.Activities.IgnoreQueryFilters().Select(a => a.Id).Order().ToArrayAsync());
        Assert.Equal(keptActivities, await db.ActivityLaps.IgnoreQueryFilters().Select(l => l.ActivityId).Order().ToArrayAsync());
        Assert.Equal([quotes.Live, quotes.Recent], await db.Quotes.IgnoreQueryFilters().Select(q => q.Id).Order().ToArrayAsync());
    }

    [Fact]
    public async Task TheServiceSweepsAfterStartupThenDaily_AndSurvivesAFailedSweep()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var time = new DelayTrackingTime(new DateTimeOffset(2030, 1, 10, 0, 0, 0, TimeSpan.Zero));
        await SeedAsync(db, time.GetUtcNow().UtcDateTime, TimeSpan.FromSeconds(1));

        var sweeps = 0;
        await using var provider = new ServiceCollection()
            .AddDbContext<AppDbContext>(o => o.UseSqlite(conn))
            .AddScoped(sp => ++sweeps == 1
                ? throw new InvalidOperationException("first sweep fails")
                : new SoftDeletePurger(sp.GetRequiredService<AppDbContext>(), time))
            .BuildServiceProvider();
        using var service = new SoftDeletePurgeService(
            provider.GetRequiredService<IServiceScopeFactory>(), NullLogger<SoftDeletePurgeService>.Instance, time);

        await service.StartAsync(CancellationToken.None);
        Assert.Equal(TimeSpan.FromMinutes(1), await time.NextDelayAsync());
        Assert.Equal(0, sweeps);

        time.Advance(TimeSpan.FromMinutes(1));
        Assert.Equal(TimeSpan.FromDays(1), await time.NextDelayAsync());
        Assert.Equal(1, sweeps);
        Assert.Equal(3, await db.Quotes.IgnoreQueryFilters().CountAsync());

        time.Advance(TimeSpan.FromDays(1));
        Assert.Equal(TimeSpan.FromDays(1), await time.NextDelayAsync());
        Assert.Equal(2, sweeps);
        Assert.Equal(1, await db.Quotes.IgnoreQueryFilters().CountAsync()); // a day on, the recent one has expired too

        await service.StopAsync(CancellationToken.None);
        Assert.True(service.ExecuteTask!.IsCompletedSuccessfully);
    }

    // Reports each delay the service starts. The next one starting is the proof
    // that the sweep before it has finished, so the test never polls or races it.
    private sealed class DelayTrackingTime(DateTimeOffset start) : FakeTimeProvider(start)
    {
        private readonly Channel<TimeSpan> _delays = Channel.CreateUnbounded<TimeSpan>();

        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            var timer = base.CreateTimer(callback, state, dueTime, period);
            _delays.Writer.TryWrite(dueTime);
            return timer;
        }

        public async Task<TimeSpan> NextDelayAsync() =>
            await _delays.Reader.ReadAsync().AsTask().WaitAsync(TimeSpan.FromSeconds(10));
    }
}
