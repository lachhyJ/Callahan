using Callahan.Api.Models;

namespace Callahan.Api.Services;

// Merges laps the watch app flagged as continuing the one before: a lap press
// made by mistake and undone on the watch. The recording still holds both
// laps (a Connect IQ app can't delete one), so the sync sends the start of
// each flagged lap and the pair is folded back into one here.
public static class LapJoiner
{
    // FIT lap starts are whole seconds; Garmin's lap start times carry
    // fractions, so a flagged start matches the lap within this much.
    private const double MatchToleranceSeconds = 2;

    // Starts are seconds from the first lap's start. Returns the laps that were
    // folded into their predecessor, for the caller to delete; the rest are
    // renumbered consecutively. Laps without a start time can't be matched.
    public static List<ActivityLap> Join(List<ActivityLap> laps, IReadOnlyCollection<int> joinedStarts)
    {
        var removed = new List<ActivityLap>();
        var ordered = laps.OrderBy(l => l.LapIndex).ToList();
        if (joinedStarts.Count == 0 || ordered.Count < 2 || ordered[0].StartTimeGmt is null) return removed;
        var origin = ordered[0].StartTimeGmt!.Value;

        foreach (var start in joinedStarts.OrderBy(s => s))
        {
            var lap = ordered.FirstOrDefault(l => !removed.Contains(l) && l.StartTimeGmt is not null
                && Math.Abs((l.StartTimeGmt.Value - origin).TotalSeconds - start) <= MatchToleranceSeconds);
            if (lap is null) continue;
            var previous = ordered.TakeWhile(l => l != lap).LastOrDefault(l => !removed.Contains(l));
            if (previous is null) continue;  // the first lap has nothing before it
            Merge(previous, lap);
            removed.Add(lap);
        }

        var index = ordered[0].LapIndex;
        foreach (var lap in ordered.Where(l => !removed.Contains(l))) lap.LapIndex = index++;
        return removed;
    }

    private static void Merge(ActivityLap into, ActivityLap from)
    {
        var intoSeconds = into.DurationSeconds ?? 0;
        var fromSeconds = from.DurationSeconds ?? 0;
        into.DistanceM = Sum(into.DistanceM, from.DistanceM);
        into.DurationSeconds = Sum(into.DurationSeconds, from.DurationSeconds);
        into.MovingDurationSeconds = Sum(into.MovingDurationSeconds, from.MovingDurationSeconds);
        into.MaxSpeedMps = Max(into.MaxSpeedMps, from.MaxSpeedMps);
        into.MaxHeartRate = into.MaxHeartRate is null ? from.MaxHeartRate
            : from.MaxHeartRate is null ? into.MaxHeartRate : Math.Max(into.MaxHeartRate.Value, from.MaxHeartRate.Value);
        into.AvgHeartRate = intoSeconds + fromSeconds > 0 && into.AvgHeartRate is not null && from.AvgHeartRate is not null
            ? (int)Math.Round((into.AvgHeartRate.Value * intoSeconds + from.AvgHeartRate.Value * fromSeconds) / (intoSeconds + fromSeconds))
            : into.AvgHeartRate ?? from.AvgHeartRate;
        into.AvgSpeedMps = into.DurationSeconds is > 0 && into.DistanceM is not null
            ? into.DistanceM / into.DurationSeconds : into.AvgSpeedMps;
        // The merged lap is a new stretch: any earlier on/off-field call is
        // recomputed with the other derived figures.
        into.FieldState = null;
    }

    private static decimal? Sum(decimal? a, decimal? b) => a is null ? b : b is null ? a : a + b;
    private static decimal? Max(decimal? a, decimal? b) => a is null ? b : b is null ? a : Math.Max(a.Value, b.Value);
}
