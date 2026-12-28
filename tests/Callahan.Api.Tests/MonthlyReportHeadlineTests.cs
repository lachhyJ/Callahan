using Callahan.Api.DTOs;
using Callahan.Api.Services;

namespace Callahan.Api.Tests;

public class MonthlyReportHeadlineTests
{
    private static ConsistencySectionDto Consistency(decimal perWeek, decimal trailingPerWeek) =>
        new(TotalSessions: (int)Math.Round(perWeek * 4), WeeksInMonth: 4m,
            SessionsPerWeek: perWeek, TrailingSessionsPerWeek: trailingPerWeek,
            SessionsByType: [], WeeklyTargets: [], DaysTrained: 0, DaysInMonth: 30);

    private static LoadProgressionSectionDto Load(
        int prs = 0, int stalls = 0, decimal moverDelta = 0m)
    {
        var day = new DateOnly(2026, 8, 1);
        var set = new LiftSetDto(100m, 8, 126.7m);
        var basis = nameof(LiftBasis.E1Rm);

        var prList = Enumerable.Range(0, prs)
            .Select(i => new PrDto(i, $"Ex{i}", set, null, basis, day)).ToList();
        var stallList = Enumerable.Range(0, stalls)
            .Select(i => new StallDto(i, $"Ex{i}", 5, day, set, basis)).ToList();
        var movers = moverDelta == 0m
            ? new List<MoverDto>()
            : [new MoverDto(1, "Ex", set, new LiftSetDto(100m + moverDelta, 8, null), moverDelta, basis, day)];
        return new LoadProgressionSectionDto(prList, movers, stallList, [], WindowSessions: 8);
    }

    [Theory]
    // Pace held, bar moving, no stalls.
    [InlineData(2.5, 2.0, 2, 0, 5, "Strong month")]
    [InlineData(1.2, 2.0, 1, 0, 0, "Down month")]
    // A high-volume month full of plateaus is Steady, not Down: only a real drop
    // in training frequency makes a month "Down".
    [InlineData(2.5, 2.0, 1, 3, 0, "Steady month")]
    // Pace held but nothing moving.
    [InlineData(2.0, 2.0, 0, 0, 0, "Steady month")]
    // Down, but not past the 0.8x floor.
    [InlineData(1.8, 2.0, 1, 0, 0, "Steady month")]
    // A first month has no trailing rate to fall short of.
    [InlineData(2.0, 0.0, 3, 0, 0, "Strong month")]
    public void VerdictFollowsPaceThenProgress(
        double perWeek, double trailing, int prs, int stalls, int moverDelta, string expected)
    {
        var verdict = MonthlyReportBuilder.ClassifyMonth(
            Consistency((decimal)perWeek, (decimal)trailing), Load(prs, stalls, moverDelta));
        Assert.Equal(expected, verdict);
    }
}
