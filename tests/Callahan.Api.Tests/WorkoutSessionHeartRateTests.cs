using Callahan.Api.Controllers;
using Callahan.Api.Data;
using Callahan.Api.DTOs;
using Callahan.Api.Models;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Tests;

// The gym-session heart-rate stream: stored once per session, replaced (not
// duplicated) on a re-sync, read back as the same gapped series it was given,
// and reported on the strength sync result so the script can skip a fetch.
public class WorkoutSessionHeartRateTests
{
    private static async Task<(AppDbContext db, WorkoutSession session)> Seed(SqliteConnection conn)
    {
        var db = TestData.OpenDb(conn);
        var session = new WorkoutSession
        {
            Date = new DateOnly(2026, 11, 24),
            StartedAt = new DateTime(2026, 11, 24, 1, 5, 0, DateTimeKind.Utc),
        };
        db.WorkoutSessions.Add(session);
        await db.SaveChangesAsync();
        return (db, session);
    }

    private static HeartRateStreamDto Stream(params (int t, int hr)[] samples) =>
        new(1_795_482_350_000, samples.Select(s => s.t).ToList(), samples.Select(s => s.hr).ToList());

    [Fact]
    public async Task PutThenGet_RoundTripsTheGappedSeries()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        var (db, session) = await Seed(conn);
        using var _ = db;
        var controller = new WorkoutSessionsController(db);

        // 3 s -> 9 s is a gap: the stored series keeps it, never fills it.
        Assert.IsType<NoContentResult>(await controller.ReplaceHeartRate(session.Id, Stream((0, 80), (1, 82), (2, 85), (9, 101))));

        var got = Assert.IsType<HeartRateStreamDto>(
            Assert.IsType<OkObjectResult>((await controller.GetHeartRate(session.Id)).Result).Value);
        Assert.Equal(1_795_482_350_000, got.StartEpochMs);
        Assert.Equal([0, 1, 2, 9], got.T);
        Assert.Equal([80, 82, 85, 101], got.Hr);
    }

    [Fact]
    public async Task Put_ReplacesTheExistingRowRatherThanAddingASecond()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        var (db, session) = await Seed(conn);
        using var _ = db;
        var controller = new WorkoutSessionsController(db);

        await controller.ReplaceHeartRate(session.Id, Stream((0, 80), (1, 81)));
        await controller.ReplaceHeartRate(session.Id, Stream((0, 90), (1, 91), (2, 92)));

        var row = await db.WorkoutSessionHeartRates.SingleAsync();
        Assert.Equal(3, row.SampleCount);
    }

    [Fact]
    public async Task Put_MismatchedOrEmptyArrays_IsRejected()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        var (db, session) = await Seed(conn);
        using var _ = db;
        var controller = new WorkoutSessionsController(db);

        Assert.IsType<BadRequestObjectResult>(
            await controller.ReplaceHeartRate(session.Id, new HeartRateStreamDto(0, [0, 1], [80])));
        Assert.IsType<BadRequestObjectResult>(
            await controller.ReplaceHeartRate(session.Id, new HeartRateStreamDto(0, [], [])));
        Assert.Empty(db.WorkoutSessionHeartRates);
    }

    [Fact]
    public async Task Put_UnknownSession_IsNotFound_AndGetWithNoStreamIsNoContent()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        var (db, session) = await Seed(conn);
        using var _ = db;
        var controller = new WorkoutSessionsController(db);

        Assert.IsType<NotFoundResult>(await controller.ReplaceHeartRate(999, Stream((0, 80))));
        Assert.IsType<NoContentResult>((await controller.GetHeartRate(session.Id)).Result);
    }

    [Fact]
    public async Task StrengthSync_ReportsHowManyHeartRateSamplesAreAlreadyStored()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        var (db, session) = await Seed(conn);
        using var _ = db;
        var sessions = new WorkoutSessionsController(db);
        var strength = new GarminStrengthController(db);

        GarminStrengthSyncResultDto Sync() => Assert.IsType<GarminStrengthSyncResultDto>(
            Assert.IsType<OkObjectResult>(strength.Sync(new SyncGarminStrengthRequest(
                "g1", session.Date, session.StartedAt, 3600, 300, 90, 50m, 1m, 1m, "BASE", null, null))
                .GetAwaiter().GetResult().Result).Value);

        var first = Sync();
        Assert.True(first.Matched);
        Assert.Equal(0, first.HeartRateSampleCount);

        await sessions.ReplaceHeartRate(session.Id, Stream((0, 80), (1, 82), (2, 85)));
        Assert.Equal(3, Sync().HeartRateSampleCount);
    }
}
