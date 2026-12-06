using Callahan.Api.Models;
using Callahan.Api.Services;

namespace Callahan.Api.Tests;

// Laps the watch app flagged as continuing the one before (an undone lap
// press) are merged back into it.
public class LapJoinerTests
{
    private static readonly DateTime Start = new(2026, 12, 6, 4, 35, 10, DateTimeKind.Utc);

    // Laps back to back from Start; each is (seconds, metres, avg HR, max HR).
    private static List<ActivityLap> Laps(params (int Seconds, int Metres, int Hr, int MaxHr)[] spec)
    {
        var laps = new List<ActivityLap>();
        var at = Start;
        foreach (var (s, m, hr, max) in spec)
        {
            laps.Add(new ActivityLap
            {
                LapIndex = laps.Count + 1, StartTimeGmt = at, DurationSeconds = s, MovingDurationSeconds = s,
                DistanceM = m, AvgHeartRate = hr, MaxHeartRate = max, MaxSpeedMps = m / (decimal)s,
                IntensityType = "ACTIVE",
            });
            at = at.AddSeconds(s);
        }
        return laps;
    }

    [Fact]
    public void AFlaggedLapIsFoldedIntoTheOneBefore()
    {
        var laps = Laps((60, 100, 140, 160), (5, 8, 160, 170), (55, 90, 150, 165));

        var removed = LapJoiner.Join(laps, [60]);

        Assert.Equal(laps[1], Assert.Single(removed));
        var first = laps[0];
        Assert.Equal(65m, first.DurationSeconds);
        Assert.Equal(108m, first.DistanceM);
        Assert.Equal(170, first.MaxHeartRate);
        Assert.Equal(142, first.AvgHeartRate);  // (140 x 60 s + 160 x 5 s) / 65 s = 141.5
        Assert.Equal(108m / 65m, first.AvgSpeedMps);
        Assert.Equal(2, laps[2].LapIndex);      // renumbered over the gap
    }

    [Fact]
    public void ChainedFlagsFoldIntoTheLapBeforeTheRun()
    {
        var laps = Laps((60, 100, 140, 160), (5, 8, 150, 150), (5, 8, 150, 150), (40, 70, 130, 140));

        var removed = LapJoiner.Join(laps, [60, 65]);

        Assert.Equal(2, removed.Count);
        Assert.Equal(70m, laps[0].DurationSeconds);
        Assert.Equal(116m, laps[0].DistanceM);
    }

    [Fact]
    public void FlagsThatMatchNoLapOrTheFirstLapChangeNothing()
    {
        var laps = Laps((60, 100, 140, 160), (60, 100, 150, 160));

        Assert.Empty(LapJoiner.Join(laps, [0, 31, 500]));

        Assert.Equal(2, laps.Count);
        Assert.Equal(60m, laps[0].DurationSeconds);
    }

    [Fact]
    public void StartsMatchWithinASecondOrTwo()
    {
        var laps = Laps((60, 100, 140, 160), (60, 100, 150, 160));
        laps[1].StartTimeGmt = Start.AddSeconds(60.6);

        Assert.Single(LapJoiner.Join(laps, [61]));
    }

    [Fact]
    public void NoFlagsLeavesTheLapsAlone()
    {
        var laps = Laps((60, 100, 140, 160), (60, 100, 150, 160));

        Assert.Empty(LapJoiner.Join(laps, []));
        Assert.Equal([1, 2], laps.Select(l => l.LapIndex));
    }
}
