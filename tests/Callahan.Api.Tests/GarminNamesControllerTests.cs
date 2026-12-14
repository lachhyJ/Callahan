using Callahan.Api.Controllers;
using Callahan.Api.DTOs;
using Callahan.Api.Models;
using Callahan.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Tests;

// The rename queue the sync container drains: what it reports back changes
// the stored name, and only clears the queue entry the report is about.
public class GarminNamesControllerTests
{
    private const int Pod = 6;

    private static async Task<Activity> AddDefaultNamedPod(Callahan.Api.Data.AppDbContext db, string? pending)
    {
        var a = new Activity
        {
            Date = new DateOnly(2026, 11, 4),
            Type = ActivityType.Ultimate,
            Source = ActivitySource.Garmin,
            DurationSeconds = 3600,
            Notes = "Melbourne Ultimate Disc",
            GarminActivityId = "555",
            RawJson = """{"locationName":"Melbourne"}""",
            ActivitySessionTypeId = Pod,
            GarminNamePending = pending,
        };
        a.SessionTags.Add(new ActivitySessionTag { ActivitySessionTypeId = Pod });
        db.Activities.Add(a);
        await db.SaveChangesAsync();
        return a;
    }

    [Theory]
    // Renamed: Garmin now has the name, and Callahan remembers it set it.
    [InlineData("renamed", "Pod", null, "Pod", "Pod", "Pod", null)]
    // Skipped: a hand rename in Garmin wins and is copied in.
    [InlineData("skipped", "Pod", "WTJ Pod", "Pod", "WTJ Pod", null, null)]
    // A re-tag queued a newer name after the sync read the queue: it survives.
    [InlineData("renamed", "Pod", null, "Chilly Training", "Pod", "Pod", "Chilly Training")]
    public async Task ReportUpdatesNameAndClearsOnlyItsOwnEntry(
        string outcome, string reportedName, string? liveName, string pendingAtReport,
        string expectedNotes, string? expectedSet, string? expectedPending)
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await AddDefaultNamedPod(db, pendingAtReport);

        var result = await new GarminNamesController(db).ReportResult(a.Id,
            new GarminNameResultRequest(outcome, reportedName, liveName));

        Assert.IsType<NoContentResult>(result);
        await db.Entry(a).ReloadAsync();
        Assert.Equal(expectedNotes, a.Notes);
        Assert.Equal(expectedSet, a.GarminNameSet);
        Assert.Equal(expectedPending, a.GarminNamePending);
    }

    [Fact]
    public async Task UnknownOutcomeIsRefused()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await AddDefaultNamedPod(db, "Pod");

        var result = await new GarminNamesController(db).ReportResult(a.Id,
            new GarminNameResultRequest("done", "Pod", null));

        Assert.IsType<BadRequestObjectResult>(result);
    }

    [Theory]
    [InlineData("", true)]
    [InlineData("   ", true)]
    [InlineData("x", false)]
    [InlineData("xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", true)] // 81 chars, one over the cap
    public async Task ManualRenameRefusesBadInput(string name, bool fromGarmin)
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await AddDefaultNamedPod(db, null);
        if (!fromGarmin) { a.GarminActivityId = null; await db.SaveChangesAsync(); }

        var result = await new GarminNamesController(db).SetManual(a.Id, new SetGarminNameRequest(name));

        Assert.IsType<BadRequestObjectResult>(result.Result);
        Assert.Null((await db.Activities.SingleAsync(x => x.Id == a.Id)).GarminNamePending);
    }

    // A name typed in Callahan outranks the derived one before it's pushed,
    // and once pushed is protected like a name typed in Garmin.
    [Fact]
    public async Task ManualNameSurvivesRetagBeforeAndAfterThePush()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await AddDefaultNamedPod(db, null);
        var names = new GarminNamesController(db);
        var tags = new ActivitiesController(db);
        const int ClubTraining = 7;

        await names.SetManual(a.Id, new SetGarminNameRequest("  WTJ Pod  "));
        await tags.UpdateSessionTypes(a.Id, new UpdateActivitySessionTagsRequest(ClubTraining, null));
        var pending = Assert.Single(Assert.IsType<List<PendingGarminNameDto>>(
            Assert.IsType<OkObjectResult>((await names.GetPending()).Result).Value));
        Assert.Equal(("WTJ Pod", true), (pending.Name, pending.Manual));

        await names.ReportResult(a.Id, new GarminNameResultRequest("renamed", "WTJ Pod", null));
        await tags.UpdateSessionTypes(a.Id, new UpdateActivitySessionTagsRequest(Pod, null));

        db.ChangeTracker.Clear();
        var after = await db.Activities.SingleAsync(x => x.Id == a.Id);
        Assert.Equal("WTJ Pod", after.Notes);
        Assert.Null(after.GarminNameSet);
        Assert.Null(after.GarminNamePending);
        Assert.False(after.GarminNameManual);
    }

    [Fact]
    public async Task StatusReportsNameAndPending_AndNotFoundForUnknownId()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await AddDefaultNamedPod(db, "Pod");
        var controller = new GarminNamesController(db);

        var status = Assert.IsType<GarminNameStatusDto>(Assert.IsType<OkObjectResult>((await controller.GetStatus(a.Id)).Result).Value);

        Assert.Equal(("Melbourne Ultimate Disc", "Pod"), (status.Name, status.Pending));
        Assert.IsType<NotFoundResult>((await controller.GetStatus(a.Id + 1)).Result);
    }

    [Theory]
    [InlineData(true, null)]
    [InlineData(false, "Pod")]
    public async Task BackfillQueuesOnlyWhenNotADryRun(bool dryRun, string? expectedPending)
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await AddDefaultNamedPod(db, null);

        var ok = Assert.IsType<OkObjectResult>((await new GarminNamesController(db).Backfill(dryRun)).Result);
        var listed = Assert.IsType<List<GarminNameBackfillDto>>(ok.Value);

        Assert.Equal("Pod", Assert.Single(listed).Name);
        db.ChangeTracker.Clear();
        Assert.Equal(expectedPending, (await db.Activities.SingleAsync(x => x.Id == a.Id)).GarminNamePending);
        var pending = Assert.IsType<List<PendingGarminNameDto>>(
            Assert.IsType<OkObjectResult>((await new GarminNamesController(db).GetPending()).Result).Value);
        Assert.Equal(dryRun ? 0 : 1, pending.Count);
    }

    private const int GameType = 8;

    private static async Task<Activity> AddGame(Callahan.Api.Data.AppDbContext db, string notes, string tournament, string? opponent = null, string? set = null)
    {
        var t = new Tournament { Name = tournament, StartDate = new DateOnly(2026, 12, 12), EndDate = new DateOnly(2026, 12, 13) };
        var a = new Activity
        {
            Date = new DateOnly(2026, 12, 12),
            Type = ActivityType.Ultimate,
            Source = ActivitySource.Garmin,
            DurationSeconds = 3600,
            Notes = notes,
            GarminActivityId = Guid.NewGuid().ToString(),
            ActivitySessionTypeId = GameType,
            Tournament = t,
            Opponent = opponent,
            GarminNameSet = set,
        };
        a.SessionTags.Add(new ActivitySessionTag { ActivitySessionTypeId = GameType });
        db.Activities.Add(a);
        await db.SaveChangesAsync();
        return a;
    }

    [Theory]
    [InlineData("MT26 vs Jugger", "Jugger")]
    [InlineData("AUC D2 vs Hot Mess", "Hot Mess")]
    [InlineData("VUC vs Tom's Tim Tams", "Tom's Tim Tams")]
    [InlineData("Melbourne Ultimate Disc", null)]
    [InlineData("MT26 vs ", null)]
    [InlineData(null, null)]
    public void OpponentIsWhatFollowsVs(string? name, string? expected) =>
        Assert.Equal(expected, GarminActivityNamer.OpponentFromName(name));

    [Fact]
    public async Task BackfillGamesIsADryRunUnlessAsked_AndOverridesHandNames()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var hand = await AddGame(db, "MT26 vs Jugger", "Melb Tourney 26");
        var noVs = await AddGame(db, "Game two", "Melb Tourney 26");
        var done = await AddGame(db, "Melb Tourney 26 vs Mudlarks", "Melb Tourney 26", opponent: "Mudlarks");

        var dry = Assert.IsType<List<GarminNameBackfillDto>>(
            Assert.IsType<OkObjectResult>((await new GarminNamesController(db).BackfillGames(true)).Result).Value);
        var only = Assert.Single(dry);
        Assert.Equal("Melb Tourney 26 vs Jugger", only.Name);
        Assert.Equal("Jugger", only.Opponent);
        await db.Entry(hand).ReloadAsync();
        Assert.Null(hand.GarminNamePending);
        Assert.Null(hand.Opponent);

        await new GarminNamesController(db).BackfillGames(false);
        await db.Entry(hand).ReloadAsync();
        Assert.Equal("Melb Tourney 26 vs Jugger", hand.GarminNamePending);
        Assert.True(hand.GarminNameManual);
        Assert.Equal("Jugger", hand.Opponent);
        // No " vs " in the name and no opponent: nothing to build. Already right: left alone.
        await db.Entry(noVs).ReloadAsync();
        Assert.Null(noVs.GarminNamePending);
        await db.Entry(done).ReloadAsync();
        Assert.Null(done.GarminNamePending);
    }

    [Fact]
    public async Task SettingTheOpponentQueuesTheFullNameOverAHandName()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var a = await AddGame(db, "MT26 vs Jugger", "Melb Tourney 26");

        var res = await new ActivitiesController(db).UpdateOpponent(a.Id, new UpdateActivityOpponentRequest("  Jugger Jrs "));

        Assert.IsType<OkObjectResult>(res.Result);
        await db.Entry(a).ReloadAsync();
        Assert.Equal("Jugger Jrs", a.Opponent);
        Assert.Equal("Melb Tourney 26 vs Jugger Jrs", a.GarminNamePending);
        Assert.True(a.GarminNameManual);

        // Clearing the opponent keeps the name Garmin already has.
        await new ActivitiesController(db).UpdateOpponent(a.Id, new UpdateActivityOpponentRequest(" "));
        await db.Entry(a).ReloadAsync();
        Assert.Null(a.Opponent);
        Assert.Equal("Melb Tourney 26 vs Jugger Jrs", a.GarminNamePending);
    }

    [Fact]
    public async Task MovingAGameToAnotherTournamentRenamesOnlyANameCallahanSet()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var ours = await AddGame(db, "VUC 26 vs Pels", "VUC 26", opponent: "Pels", set: "VUC 26 vs Pels");
        var hand = await AddGame(db, "VUC vs Pels", "VUC 26", opponent: "Pels");
        var next = new Tournament { Name = "VUC 27", StartDate = new DateOnly(2027, 2, 20), EndDate = new DateOnly(2027, 2, 21) };
        db.Tournaments.Add(next);
        await db.SaveChangesAsync();

        await new ActivitiesController(db).UpdateTournament(ours.Id, new UpdateActivityTournamentRequest(next.Id));
        await new ActivitiesController(db).UpdateTournament(hand.Id, new UpdateActivityTournamentRequest(next.Id));

        await db.Entry(ours).ReloadAsync();
        await db.Entry(hand).ReloadAsync();
        Assert.Equal("VUC 27 vs Pels", ours.GarminNamePending);
        Assert.Null(hand.GarminNamePending);
    }
}
