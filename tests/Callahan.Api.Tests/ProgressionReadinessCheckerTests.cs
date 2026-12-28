using Callahan.Api.Models;
using Callahan.Api.Services;
using static Callahan.Api.Services.ProgressionReadinessChecker;

namespace Callahan.Api.Tests;

// Double progression, mechanically: ready only once every prescribed set
// from the last qualifying session hit the rep ceiling. Pure function of the
// slot's targets and that session's sets, so no database is needed.
public class ProgressionReadinessCheckerTests
{
    private static readonly DateOnly Today = new(2026, 9, 13);

    // Sets are written as reps in the order logged, with a prefix for the type:
    // w = warm-up, f = failure, d = drop.
    [Theory]
    [InlineData("every prescribed set at the ceiling", 3, 8, "8 8 9", true)]
    [InlineData("one set short of the ceiling", 3, 8, "8 7 8", false)]
    [InlineData("fewer sets than prescribed", 3, 8, "8 8", false)]
    [InlineData("no ceiling, whatever was logged", 3, null, "50 50 50", false)]
    [InlineData("a warm-up doesn't count toward the target sets", 2, 10, "w20 10 10", true)]
    [InlineData("nor does it stand in for a missing one", 2, 10, "w20 10", false)]
    [InlineData("failure sets count as normal", 2, 10, "f10 f10", true)]
    [InlineData("drop sets count as normal", 2, 10, "d10 d10", true)]
    [InlineData("an extra set beyond the target may fall short", 2, 8, "8 8 1", true)]
    public void Ready_only_when_every_prescribed_set_hits_the_ceiling(
        string why, int targetSets, int? repsMax, string logged, bool expected)
    {
        var result = Evaluate(new SlotInput(targetSets, repsMax), Today, Sets(logged));

        Assert.True(expected == result.Ready, why);
    }

    [Fact]
    public void No_prior_session_is_not_ready()
    {
        Assert.False(Evaluate(new SlotInput(TargetSets: 3, TargetRepsMax: 8), null, []).Ready);
    }

    private static SetInput[] Sets(string logged) => logged.Split(' ')
        .Select((s, i) => new SetInput(i + 1, int.Parse(s.TrimStart('w', 'f', 'd')), s[0] switch
        {
            'w' => SetType.Warmup,
            'f' => SetType.Failure,
            'd' => SetType.Drop,
            _ => SetType.Normal,
        }))
        .ToArray();
}
