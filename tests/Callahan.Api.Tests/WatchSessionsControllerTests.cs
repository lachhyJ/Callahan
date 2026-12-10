using Callahan.Api.Controllers;
using Callahan.Api.Data;
using Callahan.Api.DTOs;
using Callahan.Api.Models;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Tests;

// The watch app data the sync reads out of a recording: the type picked on
// the watch replaces the sync-time guess and queues the Garmin rename once;
// a later re-sync only refreshes the blocks.
public class WatchSessionsControllerTests
{
    private const int Throws = 5;
    private const int Pod = 6;
    private const int Game = 8;
    private const int EasyRun = 3;

    // A Wednesday evening, 2 h: the slot classifier alone calls it Club Training.
    private static async Task<Activity> Synced(AppDbContext db)
    {
        await new ActivitiesController(db).Create(new CreateActivityRequest(
            Date: new DateOnly(2026, 9, 9), Type: "Ultimate", DurationSeconds: 7200,
            DistanceKm: null, Calories: null, AvgHeartRate: null, Notes: "Melbourne Ultimate Disc",
            Source: "Garmin", GarminActivityId: "1",
            RawJson: """{"locationName":"Melbourne","startTimeLocal":"2026-09-09 19:00:00"}"""));
        return await Reload(db);
    }

    private static Task<Activity> Reload(AppDbContext db) =>
        db.Activities.Include(a => a.ActivitySessionType).Include(a => a.SessionTags).SingleAsync();

    private static WatchDataRequest Data(int typeId = Pod, List<WatchBlockData>? blocks = null) =>
        new(typeId, blocks ?? [new("Gameplay", "gameplay", 1200, 7203), new(" Drill 1 ", "drill", 0, 1200)]);

    [Fact]
    public async Task TheWatchTypeReplacesTheGuessAndQueuesTheRename()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await Synced(db);
        Assert.Equal("Club Training", a.ActivitySessionType?.Name);
        var watch = new WatchSessionsController(db);

        Assert.IsType<OkObjectResult>((await watch.Put(a.Id, Data())).Result);

        a = await Reload(db);
        Assert.Equal(Pod, a.ActivitySessionTypeId);
        Assert.Equal(Pod, Assert.Single(a.SessionTags).ActivitySessionTypeId);
        Assert.Equal("Pod", a.GarminNamePending);
        var dto = Assert.IsType<OkObjectResult>((await watch.Get(a.Id)).Result).Value as WatchDataDto;
        Assert.Equal(["Drill 1", "Gameplay"], dto!.Blocks.Select(b => b.Name));
        Assert.Equal("Pod", dto.SessionTypeName);
        Assert.IsType<NotFoundResult>((await watch.Get(a.Id + 1)).Result);
    }

    // The sync re-reads a recent recording while this is false.
    [Fact]
    public async Task TheSyncResponseSaysWhetherWatchDataIsStored()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await Synced(db);

        async Task<bool?> Resync()
        {
            var result = await new ActivitiesController(db).Create(new CreateActivityRequest(
                new DateOnly(2026, 9, 9), "Ultimate", 7200, null, null, null, null, "Garmin", "1"));
            return ((ActivityDto)((OkObjectResult)result.Result!).Value!).HasWatchData;
        }

        Assert.False(await Resync());
        await new WatchSessionsController(db).Put(a.Id, Data());
        Assert.True(await Resync());
    }

    [Fact]
    public async Task ALateUploadKeepsATypePickedByHand()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await Synced(db);
        await new ActivitiesController(db).UpdateSessionTypes(a.Id, new UpdateActivitySessionTagsRequest(Throws, [Throws]));

        await new WatchSessionsController(db).Put(a.Id, Data());

        a = await Reload(db);
        Assert.Equal(Throws, a.ActivitySessionTypeId);
        Assert.Equal(Throws, Assert.Single(a.SessionTags).ActivitySessionTypeId);
        Assert.Equal(2, await db.WatchSessions.SelectMany(w => w.Blocks).CountAsync());
    }

    [Fact]
    public async Task HalfTimeIsStoredOnTheBlockItFallsIn()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await Synced(db);

        await new WatchSessionsController(db).Put(a.Id, Data() with { HalfTimeLapStarts = [4000] });

        var blocks = await db.WatchBlocks.AsNoTracking().OrderBy(b => b.Index).ToListAsync();
        Assert.Equal([[], [4000]], blocks.Select(b => b.HalfTimeStarts));
    }

    [Fact]
    public async Task AReSyncRefreshesBlocksButKeepsAHandRetag()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await Synced(db);
        var watch = new WatchSessionsController(db);
        await watch.Put(a.Id, Data());
        await new ActivitiesController(db).UpdateSessionTypes(a.Id, new UpdateActivitySessionTagsRequest(Throws, null));

        await watch.Put(a.Id, Data(blocks: [new("Throwing", "throwing", 0, 7200)]));

        a = await Reload(db);
        Assert.Equal(Throws, a.ActivitySessionTypeId);
        Assert.Equal("Throwing", Assert.Single(await db.WatchBlocks.ToListAsync()).Name);
        Assert.Equal(1, await db.WatchSessions.CountAsync());
    }

    [Fact]
    public async Task AGameFromTheWatchGetsTheFieldSplit()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await Synced(db);
        Assert.Null(a.LapClassifierVersion);

        await new WatchSessionsController(db).Put(a.Id, Data(Game));

        Assert.NotNull((await Reload(db)).LapClassifierVersion);
    }

    [Fact]
    public async Task UndoneLapPressesAreMergedAndReSyncsStayIdempotent()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await Synced(db);
        var t0 = new DateTime(2026, 9, 9, 9, 0, 0, DateTimeKind.Utc);
        foreach (var (i, offset, seconds) in new[] { (1, 0, 600), (2, 600, 4), (3, 604, 596) })
            db.ActivityLaps.Add(new ActivityLap
            {
                ActivityId = a.Id, LapIndex = i, StartTimeGmt = t0.AddSeconds(offset),
                DurationSeconds = seconds, DistanceM = seconds, AvgHeartRate = 140,
            });
        await db.SaveChangesAsync();
        var watch = new WatchSessionsController(db);
        var request = Data(blocks: [new("Drill", "drill", 0, 1200)]) with { JoinedLapStarts = [600] };

        await watch.Put(a.Id, request);
        await watch.Put(a.Id, request);

        var laps = await db.ActivityLaps.OrderBy(l => l.LapIndex).ToListAsync();
        Assert.Equal([1, 2], laps.Select(l => l.LapIndex));
        Assert.Equal(604m, laps[0].DurationSeconds);
        Assert.Equal(596m, laps[1].DurationSeconds);
    }

    public static TheoryData<string, WatchDataRequest> Invalid => new()
    {
        { "not an Ultimate type", Data(EasyRun) },
        { "unknown type", Data(999) },
        { "unknown kind", Data(blocks: [new("Drill", "warmup", 0, 60)]) },
        { "blank name", Data(blocks: [new("  ", "drill", 0, 60)]) },
        { "name too long", Data(blocks: [new(new string('x', 41), "drill", 0, 60)]) },
        { "ends before it starts", Data(blocks: [new("Drill", "drill", 60, 60)]) },
        { "negative start", Data(blocks: [new("Drill", "drill", -1, 60)]) },
        { "past the activity end", Data(blocks: [new("Drill", "drill", 0, 7206)]) },
    };

    [Theory]
    [MemberData(nameof(Invalid))]
    public async Task RefusesBadWatchData(string because, WatchDataRequest request)
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await Synced(db);

        var result = await new WatchSessionsController(db).Put(a.Id, request);

        Assert.True(result.Result is BadRequestObjectResult, because);
        Assert.Equal(0, await db.WatchSessions.CountAsync());
        Assert.Equal("Club Training", (await Reload(db)).ActivitySessionType?.Name);
    }

    // The 2026-12-07 dry run: 23 s on the timer, 483 s on the clock, and the
    // whole of its watch data was refused.
    [Fact]
    public async Task APausedSessionsBlocksMayRunPastItsTimerDuration()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await Synced(db);
        a.DurationSeconds = 23;
        a.RawJson = """{"duration":22.5,"elapsedDuration":483.7}""";
        await db.SaveChangesAsync();
        List<WatchBlockData> blocks = [new("Warm-up", "misc", 0, 5), new("Vertical jump", "drill", 5, 483)];

        var result = await new WatchSessionsController(db).Put(a.Id, Data(blocks: blocks));

        Assert.IsType<OkObjectResult>(result.Result);
        Assert.Equal(2, await db.WatchBlocks.CountAsync());
    }

    [Fact]
    public async Task UnknownActivityIsNotFound()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);

        Assert.IsType<NotFoundResult>((await new WatchSessionsController(db).Put(42, Data())).Result);
    }
}
