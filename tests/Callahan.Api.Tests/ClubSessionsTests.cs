using Callahan.Api.Data;
using Callahan.Api.DTOs;
using System.Text.Json;
using Callahan.Api.Controllers;
using Callahan.Api.Models;
using Callahan.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;

namespace Callahan.Api.Tests;

public class ClubSessionsTests
{
    private const int Pod = 6;
    private const int ClubTraining = 7;
    private const int Game = 8;

    private static TrackSample S(double t, double spd) => new(t, 0, 0, spd);

    [Fact]
    public void FromTrack_CountsEffortsAndIntegratesOnlyAboveThreshold()
    {
        // Two sprints 20 s apart, each three 1 s samples at 6 m/s then a slow sample.
        var s = new List<TrackSample>
        {
            S(0, 2), S(1, 6), S(2, 6), S(3, 6), S(4, 2),
            S(20, 6), S(21, 6), S(22, 6), S(23, 2),
        };
        var f = ClubSessionMetrics.FromTrack(s);
        Assert.Equal(2, f.SprintCount);
        Assert.Equal(36, f.HighSpeedDistanceM); // 6 samples x 6 m/s x 1 s
    }

    [Fact]
    public void FromTrack_StutterAtTheThresholdIsOneEffort_AndLongGapsAddNoDistance()
    {
        var s = new List<TrackSample> { S(0, 6), S(1, 5), S(2, 6), S(3, 2), S(40, 6), S(60, 2) };
        var f = ClubSessionMetrics.FromTrack(s);
        Assert.Equal(2, f.SprintCount);          // 0-2 is one effort, 40 another
        Assert.Equal(12, f.HighSpeedDistanceM);  // 6 + 6; the 40 -> 60 s gap is skipped
    }

    [Fact]
    public void ParseRaw_ReadsMaxHrAndZones_AndRejectsAPartialZoneSet()
    {
        var full = ClubSessionMetrics.ParseRaw("""{"maxHR":195.0,"hrTimeInZone_1":4916.085,"hrTimeInZone_2":3140.81,"hrTimeInZone_3":1116.879,"hrTimeInZone_4":631.003,"hrTimeInZone_5":5.0}""");
        Assert.Equal(195, full.MaxHeartRate);
        Assert.Equal(new[] { 4916, 3141, 1117, 631, 5 }, full.ZoneSeconds);
        var summary = ClubSessionMetrics.ParseRaw("""{"movingDuration":6043.3,"moderateIntensityMinutes":52,"vigorousIntensityMinutes":55,"waterEstimated":2336.0,"differenceBodyBattery":-21}""");
        Assert.Equal((6043, 52, 55, 2336, -21), (summary.MovingSeconds, summary.ModerateIntensityMinutes,
            summary.VigorousIntensityMinutes, summary.SweatLossMl, summary.BodyBatteryChange));
        Assert.Null(full.MovingSeconds);

        var partial = ClubSessionMetrics.ParseRaw("""{"maxHR":180,"hrTimeInZone_1":10}""");
        Assert.Equal(180, partial.MaxHeartRate);
        Assert.Null(partial.ZoneSeconds);
        Assert.Null(ClubSessionMetrics.ParseRaw("not json").MaxHeartRate);
    }

    [Fact]
    public void GameplayPoints_AlternateFromTheLineUp_SkipACorrectionPress_AndFlagRunningInARest()
    {
        // Presses at 0 (line-up), 100, 160, 261 (1 s lap), 262; block ends at 400.
        // Hard running at 200-201, in the rest that starts at 160.
        var track = Enumerable.Range(0, 400).Select(i => S(i, i is 200 or 201 ? 6 : 1)).ToList();
        var a = GameplayPoints.Build([0, 100, 160, 261, 262], 400, 0, track, null);

        Assert.Equal(new[] { 100 }, a.Points.Select(p => p.StartSec)); // 261-262 is no point
        // Every stretch between presses is listed, the short one included.
        Assert.Equal(
            new[] { (0, 100, "rest"), (100, 60, "point"), (160, 101, "rest"), (261, 1, "short"), (262, 138, "rest") },
            a.Laps.Select(l => (l.StartSec, l.DurationSec, l.Kind)));
        Assert.Equal((60, 100), (a.Points[0].DurationSec, a.Points[0].RestSec));
        Assert.Equal(new GameplayFlagDto(200, 6), Assert.Single(a.Flags));

        // Add the missed press and drop the extra one: the running is now a point.
        var presses = GameplayPoints.ApplyEdits([0, 100, 160, 261, 262], """{"add":[199],"remove":[262]}""");
        Assert.Equal(new[] { 0, 100, 160, 199, 261 }, presses);
        var fixedUp = GameplayPoints.Build(presses, 400, 0, track, null);
        Assert.Equal(new[] { 100, 199 }, fixedUp.Points.Select(p => p.StartSec));
        Assert.Equal(12, fixedUp.Points[1].HighSpeedM);
        Assert.Empty(fixedUp.Flags);
    }

    [Theory]
    [InlineData(150)] // pressed during a point
    [InlineData(165)] // pressed during the rest after it
    public void GameplayPoints_HalfTimeIsNeitherPointNorRest_AndARestFollowsIt(int halfAt)
    {
        int[] before = halfAt == 150 ? [0, 100] : [0, 100, 160];
        int[] presses = [.. before, halfAt, 500, 560];

        var a = GameplayPoints.Build(presses, 700, 0, [], null, [halfAt + 1]);

        Assert.Equal(["rest", "point", .. halfAt == 150 ? Array.Empty<string>() : ["rest"], "half", "rest", "point"],
            a.Laps.Select(l => l.Kind));
        Assert.Equal([(100, false, 100), (560, true, 60)], a.Points.Select(p => (p.StartSec, p.SecondHalf, p.RestSec)));
    }

    [Fact]
    public async Task Analysis_IsOptIn_OnlyForAGameplayBlock_AndSurvivesBlocksBeingReplaced()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var id = await Add(db, ClubTraining, new DateOnly(2026, 11, 25), "{}", track: false);
        var start = new DateTime(2026, 11, 25, 8, 0, 0, DateTimeKind.Utc);
        var a = db.Activities.Single(x => x.Id == id);
        a.Track = new ActivityTrack
        {
            StartEpochMs = new DateTimeOffset(start).ToUnixTimeMilliseconds(), SampleCount = 4,
            SamplesJson = """{"t":[0,70,130,300],"lat":[0,0,0,0],"lon":[0,0,0,0],"spd":[1,2,2,0]}""",
        };
        db.ActivityLaps.Add(new ActivityLap { ActivityId = id, LapIndex = 1, StartTimeGmt = start, DurationSeconds = 60 });
        db.ActivityLaps.Add(new ActivityLap { ActivityId = id, LapIndex = 2, StartTimeGmt = start.AddSeconds(60), DurationSeconds = 120 });
        db.WatchSessions.Add(new WatchSession
        {
            ActivityId = id, ActivitySessionTypeId = ClubTraining,
            Blocks = [new WatchBlock { Name = "Gameplay", Kind = "gameplay", StartSeconds = 0, EndSeconds = 300 }],
        });
        await db.SaveChangesAsync();
        var c = new ClubSessionsController(db);
        async Task<ClubSessionBlockDto> Block() =>
            ((ClubSessionStreamDto)((OkObjectResult)(await c.GetStream(id)).Result!).Value!).Blocks.Single();

        Assert.Null((await Block()).Analysis);
        Assert.IsType<NotFoundResult>(await c.PutAnalysis(id, new(99, true)));
        Assert.IsType<NoContentResult>(await c.PutAnalysis(id, new(0, true)));
        Assert.Equal(60, Assert.Single((await Block()).Analysis!.Points).StartSec);

        var session = db.WatchSessions.Single();
        session.Blocks = [new WatchBlock { Name = "Gameplay", Kind = "gameplay", StartSeconds = 0, EndSeconds = 300 }];
        await db.SaveChangesAsync();
        Assert.NotNull((await Block()).Analysis);

        await c.PutAnalysis(id, new(0, false));
        Assert.Null((await Block()).Analysis);
    }

    // A game with one gameplay block of 300 s and presses at 0 and 60 s, and a way
    // to read that block back.
    private static async Task<(int Id, ClubSessionsController C, Func<Task<ClubSessionBlockDto>> Block)> AGame(AppDbContext db)
    {
        var id = await Add(db, Game, new DateOnly(2026, 12, 12), "{}", track: false);
        var start = new DateTime(2026, 12, 12, 8, 0, 0, DateTimeKind.Utc);
        db.Activities.Single(x => x.Id == id).Track = new ActivityTrack
        {
            StartEpochMs = new DateTimeOffset(start).ToUnixTimeMilliseconds(), SampleCount = 4,
            SamplesJson = """{"t":[0,70,130,300],"lat":[0,0,0,0],"lon":[0,0,0,0],"spd":[1,2,2,0]}""",
        };
        db.ActivityLaps.Add(new ActivityLap { ActivityId = id, LapIndex = 1, StartTimeGmt = start, DurationSeconds = 60 });
        db.ActivityLaps.Add(new ActivityLap { ActivityId = id, LapIndex = 2, StartTimeGmt = start.AddSeconds(60), DurationSeconds = 120 });
        db.WatchSessions.Add(new WatchSession
        {
            ActivityId = id, ActivitySessionTypeId = Game,
            Blocks = [new WatchBlock { Name = "Gameplay", Kind = "gameplay", StartSeconds = 0, EndSeconds = 300 }],
        });
        await db.SaveChangesAsync();
        var c = new ClubSessionsController(db);
        return (id, c, async () =>
            ((ClubSessionStreamDto)((OkObjectResult)(await c.GetStream(id)).Result!).Value!).Blocks.Single());
    }

    [Fact]
    public async Task Analysis_ForAGame_IsOnWithoutARow_AndKeepsNotesAndCheckedFlags()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var (id, c, Block) = await AGame(db);

        var first = (await Block()).Analysis!;
        Assert.Equal(60, Assert.Single(first.Points).StartSec);
        Assert.Null(first.Notes);
        Assert.Empty(first.CheckedFlags);

        Assert.IsType<NoContentResult>(await c.PutAnalysisNotes(id, new(0, "  missed a press near 25:10  ")));
        Assert.IsType<NoContentResult>(await c.PutAnalysisChecked(id, new(0, ["rest:1285", "rest:1285", "long:9"])));
        var saved = (await Block()).Analysis!;
        Assert.Equal("missed a press near 25:10", saved.Notes);
        Assert.Equal(new[] { "rest:1285", "long:9" }, saved.CheckedFlags);

        // Cleared by sending nothing; a block that doesn't exist, or junk, is refused.
        await c.PutAnalysisNotes(id, new(0, " "));
        await c.PutAnalysisChecked(id, new(0, []));
        Assert.Null((await Block()).Analysis!.Notes);
        Assert.Empty((await Block()).Analysis!.CheckedFlags);
        Assert.IsType<NotFoundResult>(await c.PutAnalysisNotes(id, new(99, "x")));
        Assert.IsType<BadRequestObjectResult>(await c.PutAnalysisNotes(id, new(0, new string('x', 4001))));
        Assert.IsType<BadRequestObjectResult>(await c.PutAnalysisChecked(id, new(0, [new string('k', 41)])));
    }

    // The recorded presses stay visible beside the corrections, so the editor can
    // draw both, and sending nothing goes back to the laps as recorded.
    [Fact]
    public async Task Analysis_PressEditsSitBesideTheRecordedPresses()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var (id, c, Block) = await AGame(db);

        var recorded = (await Block()).Analysis!;
        Assert.Equal(new[] { 0, 60 }, recorded.RecordedPresses);
        Assert.Equal(300, recorded.BlockEndSec);
        Assert.IsType<NoContentResult>(await c.PutAnalysisEdits(id, new(0, [180, 180], [])));
        var edited = (await Block()).Analysis!;
        Assert.Equal(new[] { 180 }, edited.AddedPresses);
        Assert.Equal(new[] { 0, 60 }, edited.RecordedPresses);
        Assert.Equal(new[] { "rest", "point", "rest" }, edited.Laps.Select(l => l.Kind));
        Assert.IsType<NoContentResult>(await c.PutAnalysisEdits(id, new(0, [], [60])));
        var dropped = (await Block()).Analysis!;
        Assert.Equal(new[] { 60 }, dropped.RemovedPresses);
        Assert.Empty(dropped.Points);
        await c.PutAnalysisEdits(id, new(0, [], []));
        Assert.Equal((0, 0), ((await Block()).Analysis!.EditsAdded, (await Block()).Analysis!.EditsRemoved));
        Assert.IsType<BadRequestObjectResult>(await c.PutAnalysisEdits(id, new(0, [-1], [])));
        Assert.IsType<NotFoundResult>(await c.PutAnalysisEdits(id, new(99, [], [])));
    }

    // What was done with each suggested press is kept, one verdict per key (the
    // last sent wins), and sending nothing clears it.
    [Fact]
    public async Task Analysis_KeepsOneVerdictPerSuggestedPress()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var (id, c, Block) = await AGame(db);

        var at = new DateTime(2026, 12, 17, 3, 0, 0, DateTimeKind.Utc);
        SuggestionVerdictDto V(string key, string verdict) => new(key, "add", 180, null, "missing", verdict, at);
        Assert.Empty((await Block()).Analysis!.SuggestionVerdicts);
        Assert.IsType<NoContentResult>(await c.PutAnalysisSuggestions(id, new(0, [V("add:180", "dismissed"), V("add:180", "accepted"), new("move:60", "move", 20, 60, "late", "dismissed", at)])));
        var verdicts = (await Block()).Analysis!.SuggestionVerdicts;
        Assert.Equal(new[] { "add:180", "move:60" }, verdicts.Select(v => v.Key));
        Assert.Equal("accepted", verdicts[0].Verdict);
        Assert.Equal(60, verdicts[1].From);
        Assert.Equal(at, verdicts[0].At);
        Assert.IsType<BadRequestObjectResult>(await c.PutAnalysisSuggestions(id, new(0, [V("add:180", "maybe")])));
        Assert.IsType<BadRequestObjectResult>(await c.PutAnalysisSuggestions(id, new(0, [new("add:-5", "add", -5, null, "missing", "accepted", at)])));
        Assert.IsType<BadRequestObjectResult>(await c.PutAnalysisSuggestions(id, new(0, [new("x", "swap", 5, null, "missing", "accepted", at)])));
        Assert.IsType<NotFoundResult>(await c.PutAnalysisSuggestions(id, new(99, [])));
        Assert.Equal(2, (await Block()).Analysis!.SuggestionVerdicts.Count);
        await c.PutAnalysisSuggestions(id, new(0, []));
        Assert.Empty((await Block()).Analysis!.SuggestionVerdicts);
    }

    [Fact]
    public async Task Analysis_SwitchedOff_IsHiddenAndItsNotesAreKept()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var (id, c, Block) = await AGame(db);

        await c.PutAnalysisNotes(id, new(0, "windy"));
        await c.PutAnalysis(id, new(0, false));
        Assert.Null((await Block()).Analysis);
        await c.PutAnalysis(id, new(0, true));
        Assert.Equal("windy", (await Block()).Analysis!.Notes);
    }

    [Fact]
    public async Task Stream_IsNotServedForOtherSessionTypes()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var pod = await Add(db, Pod, new DateOnly(2026, 12, 12), "{}", track: true);
        Assert.IsType<NotFoundResult>((await new ClubSessionsController(db).GetStream(pod)).Result);
        Assert.IsType<NotFoundResult>(await new ClubSessionsController(db).PutAnalysis(pod, new(0, true)));
    }

    private static async Task<int> Add(Callahan.Api.Data.AppDbContext db, int typeId, DateOnly date, string raw, bool track)
    {
        var a = new Activity
        {
            Date = date, Type = ActivityType.Ultimate, Source = ActivitySource.Garmin, DurationSeconds = 7200,
            DistanceKm = 6.2m, RawJson = raw, ActivitySessionTypeId = typeId,
        };
        a.SessionTags.Add(new ActivitySessionTag { ActivitySessionTypeId = typeId });
        if (track)
            a.Track = new ActivityTrack
            {
                StartEpochMs = 0, SampleCount = 3,
                SamplesJson = JsonSerializer.Serialize(new { t = new[] { 0, 1, 2 }, lat = new[] { 0.0, 0, 0 }, lon = new[] { 0.0, 0, 0 }, spd = new[] { 6.0, 6, 2 } }),
            };
        db.Activities.Add(a);
        await db.SaveChangesAsync();
        return a.Id;
    }

    [Fact]
    public async Task List_ReturnsOnlyClubTraining_NewestFirst_WithTrackFigures()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var older = await Add(db, ClubTraining, new DateOnly(2026, 11, 18), """{"maxHR":190}""", track: false);
        // Before the count-from date: tagged Club Training but not listed.
        var before = await Add(db, ClubTraining, new DateOnly(2026, 11, 17), "{}", track: true);
        var newer = await Add(db, ClubTraining, new DateOnly(2026, 11, 22), """{"maxHR":195}""", track: true);
        await Add(db, Pod, new DateOnly(2026, 11, 20), "{}", track: true);

        var list = (List<ClubSessionDto>)((OkObjectResult)(await new ClubSessionsController(db).GetAll()).Result!).Value!;
        Assert.Equal(new[] { newer, older }, list.Select(x => x.Id));
        Assert.Equal(12m, list[0].HighSpeedDistanceM);
        Assert.Equal(1, list[0].SprintCount);
        Assert.Equal(195, list[0].MaxHeartRate);
        Assert.Null(list[1].SprintCount); // no track synced
        Assert.DoesNotContain(before, list.Select(x => x.Id));
        Assert.IsType<NotFoundResult>((await new ClubSessionsController(db).Get(before)).Result);

        var one = await new ClubSessionsController(db).Get(older);
        Assert.IsType<OkObjectResult>(one.Result);
        Assert.IsType<NotFoundResult>((await new ClubSessionsController(db).Get(99999)).Result);
    }

    [Fact]
    public async Task Stream_ReturnsSpeedHrAndLapWindows_ClampedToTheTrack()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var id = await Add(db, ClubTraining, new DateOnly(2026, 11, 25), "{}", track: false);
        var a = db.Activities.Single(x => x.Id == id);
        var start = new DateTime(2026, 11, 25, 8, 0, 0, DateTimeKind.Utc);
        a.Track = new ActivityTrack
        {
            StartEpochMs = new DateTimeOffset(start).ToUnixTimeMilliseconds(), SampleCount = 4,
            SamplesJson = """{"t":[0,2,4,600],"lat":[0,0,0,0],"lon":[0,0,0,0],"spd":[1,6.5,2,0],"hr":[90,null,140,120]}""",
        };
        // Lap 1 starts 30 s before the first sample, lap 2 runs past the last one.
        db.ActivityLaps.Add(new ActivityLap { ActivityId = id, LapIndex = 1, StartTimeGmt = start.AddSeconds(-30), DurationSeconds = 330 });
        db.ActivityLaps.Add(new ActivityLap { ActivityId = id, LapIndex = 2, StartTimeGmt = start.AddSeconds(300), DurationSeconds = 900 });
        db.ActivityLaps.Add(new ActivityLap { ActivityId = id, LapIndex = 3, StartTimeGmt = null, DurationSeconds = 10 });
        await db.SaveChangesAsync();

        var s = (ClubSessionStreamDto)((OkObjectResult)(await new ClubSessionsController(db).GetStream(id)).Result!).Value!;
        Assert.Equal(new[] { 0, 2, 4, 600 }, s.T);
        Assert.Equal(6.5, s.Spd[1]);
        Assert.Equal(new int?[] { 90, null, 140, 120 }, s.Hr);
        Assert.Equal(new[] { (1, 0, 300), (2, 300, 600) }, s.Laps.Select(l => (l.Index, l.StartSec, l.EndSec)));
        Assert.Empty(s.Blocks);
    }

    [Fact]
    public async Task Stream_WatchBlocks_ShiftedToTheTrack_WithTheirFigures_ShortOnesLeftOff()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var id = await Add(db, ClubTraining, new DateOnly(2026, 11, 25), "{}", track: false);
        var start = new DateTime(2026, 11, 25, 8, 0, 0, DateTimeKind.Utc);
        // The first GPS sample is 4 s after the activity starts.
        db.Activities.Single(x => x.Id == id).Track = new ActivityTrack
        {
            StartEpochMs = new DateTimeOffset(start.AddSeconds(4)).ToUnixTimeMilliseconds(), SampleCount = 6,
            SamplesJson = """{"t":[0,94,95,96,150,200],"lat":[0,0,0,0,0,0],"lon":[0,0,0,0,0,0],"spd":[1,6,2,7,6,0],"hr":[100,120,130,150,170,null]}""",
        };
        db.ActivityLaps.Add(new ActivityLap { ActivityId = id, LapIndex = 1, StartTimeGmt = start, DurationSeconds = 100, DistanceM = 250 });
        db.ActivityLaps.Add(new ActivityLap { ActivityId = id, LapIndex = 2, StartTimeGmt = start.AddSeconds(100), DurationSeconds = 5, DistanceM = 3 });
        db.ActivityLaps.Add(new ActivityLap { ActivityId = id, LapIndex = 3, StartTimeGmt = start.AddSeconds(105), DurationSeconds = 100, DistanceM = 400 });
        db.WatchSessions.Add(new WatchSession
        {
            ActivityId = id, ActivitySessionTypeId = ClubTraining,
            Blocks =
            [
                new WatchBlock { Index = 0, Name = "Drill", Kind = "drill", StartSeconds = 0, EndSeconds = 100 },
                new WatchBlock { Index = 1, Name = "Throwing", Kind = "throwing", StartSeconds = 100, EndSeconds = 105 },
                new WatchBlock { Index = 2, Name = "Gameplay", Kind = "gameplay", StartSeconds = 105, EndSeconds = 205 },
            ],
        });
        await db.SaveChangesAsync();

        var s = (ClubSessionStreamDto)((OkObjectResult)(await new ClubSessionsController(db).GetStream(id)).Result!).Value!;
        // The sample at t=96 is 100 s into the activity: past the drill, in the
        // 5 s block that is left off.
        Assert.Equal(new[]
        {
            new ClubSessionBlockDto("Drill", "drill", 0, 96, 100, 250, 6, 117),
            new ClubSessionBlockDto("Gameplay", "gameplay", 101, 200, 100, 400, 0, 170) { BlockStartSeconds = 105 },
        }, s.Blocks);
    }

    [Fact]
    public async Task Stream_OldTrackHasNoHr_OneLapGivesNoBands_NoTrackIs204()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var withTrack = await Add(db, ClubTraining, new DateOnly(2026, 11, 25), "{}", track: true);
        db.ActivityLaps.Add(new ActivityLap { ActivityId = withTrack, LapIndex = 1, StartTimeGmt = DateTime.UnixEpoch, DurationSeconds = 2 });
        await db.SaveChangesAsync();
        var badHr = await Add(db, ClubTraining, new DateOnly(2026, 11, 27), "{}", track: false);
        db.Activities.Single(x => x.Id == badHr).Track = new ActivityTrack
        {
            SampleCount = 3, // hr one short: dropped rather than drawn misaligned
            SamplesJson = """{"t":[0,1,2],"lat":[0,0,0],"lon":[0,0,0],"spd":[1,2,3],"hr":[90,95]}""",
        };
        await db.SaveChangesAsync();
        var noTrack = await Add(db, ClubTraining, new DateOnly(2026, 11, 26), "{}", track: false);
        var notClub = await Add(db, Pod, new DateOnly(2026, 11, 26), "{}", track: true);

        var c = new ClubSessionsController(db);
        var s = (ClubSessionStreamDto)((OkObjectResult)(await c.GetStream(withTrack)).Result!).Value!;
        Assert.Null(s.Hr);
        Assert.Empty(s.Laps);
        var bad = (ClubSessionStreamDto)((OkObjectResult)(await c.GetStream(badHr)).Result!).Value!;
        Assert.Null(bad.Hr);
        Assert.IsType<NoContentResult>((await c.GetStream(noTrack)).Result);
        Assert.IsType<NotFoundResult>((await c.GetStream(notClub)).Result);
    }
}
