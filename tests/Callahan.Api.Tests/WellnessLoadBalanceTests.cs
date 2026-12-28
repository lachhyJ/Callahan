using Callahan.Api.Controllers;
using Callahan.Api.DTOs;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;

namespace Callahan.Api.Tests;

// Garmin Training Load Balance shares the wellness upsert and the merge-only
// status PATCH. What matters: the ten columns survive a round trip through the
// real migrated schema, and the PATCH can write a balance on its own without
// disturbing the status or any other field of the day's row.
public class WellnessLoadBalanceTests
{
    private static readonly DateOnly Day = new(2026, 10, 22);

    private static async Task<List<DailyWellnessDto>> ReadAll(WellnessController controller)
    {
        var ok = Assert.IsType<OkObjectResult>((await controller.GetAll()).Result);
        return Assert.IsType<List<DailyWellnessDto>>(ok.Value);
    }

    // The 2026-10-22 values from a real Garmin payload.
    private static PatchTrainingStatusRequest RealBalance() => new(
        Day,
        BalanceAerobicLow: 225.95972, BalanceAerobicHigh: 386.15875, BalanceAnaerobic: 439.7343,
        BalanceAerobicLowMin: 190, BalanceAerobicLowMax: 453,
        BalanceAerobicHighMin: 290, BalanceAerobicHighMax: 553,
        BalanceAnaerobicMin: 0, BalanceAnaerobicMax: 262,
        BalancePhrase: "ANAEROBIC_FOCUS");

    private static void AssertRealBalance(DailyWellnessDto row)
    {
        Assert.Equal(225.95972, row.BalanceAerobicLow);
        Assert.Equal(386.15875, row.BalanceAerobicHigh);
        Assert.Equal(439.7343, row.BalanceAnaerobic);
        Assert.Equal(190, row.BalanceAerobicLowMin);
        Assert.Equal(453, row.BalanceAerobicLowMax);
        Assert.Equal(290, row.BalanceAerobicHighMin);
        Assert.Equal(553, row.BalanceAerobicHighMax);
        Assert.Equal(0, row.BalanceAnaerobicMin);
        Assert.Equal(262, row.BalanceAnaerobicMax);
        Assert.Equal("ANAEROBIC_FOCUS", row.BalancePhrase);
    }

    [Fact]
    public async Task BalanceFieldsRoundTripThroughTheUpsert()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var controller = new WellnessController(db);

        await controller.Upsert(new UpsertDailyWellnessRequest(
            Day,
            BalanceAerobicLow: 225.95972, BalanceAerobicHigh: 386.15875, BalanceAnaerobic: 439.7343,
            BalanceAerobicLowMin: 190, BalanceAerobicLowMax: 453,
            BalanceAerobicHighMin: 290, BalanceAerobicHighMax: 553,
            BalanceAnaerobicMin: 0, BalanceAnaerobicMax: 262,
            BalancePhrase: "ANAEROBIC_FOCUS"));

        AssertRealBalance(Assert.Single(await ReadAll(controller)));
    }

    [Fact]
    public async Task ARepeatUpsertWithoutABalanceClearsIt()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var controller = new WellnessController(db);

        await controller.Upsert(new UpsertDailyWellnessRequest(Day, BalanceAerobicLow: 200, BalancePhrase: "X"));
        await controller.Upsert(new UpsertDailyWellnessRequest(Day, SleepScore: 80));

        var row = Assert.Single(await ReadAll(controller));
        Assert.Null(row.BalanceAerobicLow);
        Assert.Null(row.BalancePhrase);
        Assert.Equal(80, row.SleepScore);
    }

    [Fact]
    public async Task PatchWritesTheBalanceAndLeavesStatusAndEverythingElseAlone()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var controller = new WellnessController(db);

        await controller.Upsert(new UpsertDailyWellnessRequest(
            Day, SleepScore: 80, HrvLastNightAvg: 70, TrainingStatusCode: 7, AcwrRatio: 1.1,
            RawJson: "{\"keep\":true}"));

        await controller.PatchTrainingStatus(RealBalance());

        var row = Assert.Single(await ReadAll(controller));
        AssertRealBalance(row);
        Assert.Equal(7, row.TrainingStatusCode);
        Assert.Equal(1.1, row.AcwrRatio);
        Assert.Equal(80, row.SleepScore);
        Assert.Equal(70, row.HrvLastNightAvg);
        Assert.Equal("{\"keep\":true}", db.DailyWellness.Single().RawJson);
    }

    public static TheoryData<string> PatchFields() => new(
        typeof(PatchTrainingStatusRequest).GetConstructors().Single().GetParameters()
            .Where(p => p.HasDefaultValue).Select(p => p.Name!));

    // A patch that carries only one field must not be mistaken for the empty
    // no-op: the guard lists every field, so a missed one silently drops a day
    // (no row, no error).
    [Theory]
    [MemberData(nameof(PatchFields))]
    public async Task APatchCarryingOnlyOneFieldIsNotANoOp(string field)
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var controller = new WellnessController(db);
        var ctor = typeof(PatchTrainingStatusRequest).GetConstructors().Single();
        var args = ctor.GetParameters().Select(p =>
            p.Name == nameof(PatchTrainingStatusRequest.Date) ? Day
            : p.Name != field ? null
            : p.ParameterType == typeof(string) ? "X"
            : Convert.ChangeType(7, Nullable.GetUnderlyingType(p.ParameterType)!)).ToArray();

        await controller.PatchTrainingStatus((PatchTrainingStatusRequest)ctor.Invoke(args));

        var row = Assert.Single(await ReadAll(controller));
        Assert.Equal(args.Last(a => a is not null), row.GetType().GetProperty(field)!.GetValue(row));
    }

    [Fact]
    public async Task PatchWithNullFieldsKeepsAnExistingBalance()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var controller = new WellnessController(db);

        await controller.PatchTrainingStatus(RealBalance());
        // A later patch carrying only the status must not clear the balance.
        await controller.PatchTrainingStatus(new PatchTrainingStatusRequest(Day, TrainingStatusCode: 7));

        var row = Assert.Single(await ReadAll(controller));
        AssertRealBalance(row);
        Assert.Equal(7, row.TrainingStatusCode);
    }
}
