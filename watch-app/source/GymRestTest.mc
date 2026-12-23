import Toybox.Lang;
import Toybox.Test;
import Toybox.Time;

// Unit tests, left out of device builds: scripts/sim-env/watch.sh test
// Each feeds GymRest.onPoll what GET /api/resttimer/current answers.

(:test)
function endedClearsTheSetButABare204DoesNot(logger as Test.Logger) as Boolean {
    var rest = new GymRest();
    rest.onPoll(200, {"progressId" => "p1", "exerciseName" => "Pogo Jumps", "nextSetNumber" => 1, "totalSets" => 3});
    Test.assertEqual(rest.state, GymRest.READY);
    // A rest running out with the phone locked answers 204 too: the set is still due.
    rest.onPoll(204, null);
    Test.assertEqual(rest.state, GymRest.READY);
    rest.onPoll(200, {"ended" => true});
    Test.assertEqual(rest.state, GymRest.IDLE);
    // The next workout's first set.
    rest.onPoll(200, {"progressId" => "p2", "exerciseName" => "Pogo Jumps", "nextSetNumber" => 1, "totalSets" => 3});
    Test.assertEqual(rest.state, GymRest.READY);
    return true;
}

(:test)
function endedStopsARestThatIsCounting(logger as Test.Logger) as Boolean {
    var rest = new GymRest();
    rest.onPoll(200, {"timerId" => "t1", "serverNowUtc" => "2026-12-23T01:00:00", "endsAtUtc" => "2026-12-23T01:01:30",
        "exerciseName" => "Pogo Jumps", "nextSetNumber" => 2, "totalSets" => 3});
    Test.assertEqual(rest.state, GymRest.REST);
    rest.onPoll(200, {"ended" => true});
    Test.assertEqual(rest.state, GymRest.IDLE);
    return true;
}

(:test)
function endedKeepsTheDoneScreen(logger as Test.Logger) as Boolean {
    var rest = new GymRest();
    rest.onPoll(200, {"progressId" => "p1", "doneLabel" => "Finisher?"});
    Test.assertEqual(rest.state, GymRest.DONE);
    rest.onPoll(200, {"ended" => true});
    Test.assertEqual(rest.state, GymRest.DONE);
    Test.assertEqual(rest.doneLabel, "Finished");
    return true;
}
