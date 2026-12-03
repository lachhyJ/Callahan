import Toybox.Activity;
import Toybox.ActivityRecording;
import Toybox.Lang;

// One recording: the session type picked at start, the current block, and
// laps within it. Recorded as Ultimate with the native profile's codes
// (disc golf + Ultimate sub-sport); team sport + Ultimate lands in Garmin as
// "Team Sports", which the sync ignores. Every block change is also a Garmin
// lap, so the laps pipeline sees the same edges as the blocks.
class BlockEngine {
    private var _session as ActivityRecording.Session? = null;
    private var _data as WatchAppData? = null;
    private var _typeIndex as Number = 0;
    private var _blockName as String = "";
    private var _blockKind as Number = BlockKinds.MISC;
    private var _blockStartMs as Number = 0;
    private var _lapsInBlock as Number = 1;
    private var _blocks as Number = 0;
    private var _kindCounts as Array<Number> = [0, 0, 0, 0];

    function isRecording() as Boolean { return _session != null; }
    function typeIndex() as Number { return _typeIndex; }
    function blockName() as String { return _blockName; }
    function lapsInBlock() as Number { return _lapsInBlock; }
    function blocks() as Number { return _blocks; }

    function start(typeIndex as Number) as Void {
        if (_session != null) { return; }
        _typeIndex = typeIndex;
        var session = ActivityRecording.createSession({
            :name => SessionTypes.label(typeIndex),
            :sport => Activity.SPORT_DISC_GOLF,
            :subSport => Activity.SUB_SPORT_ULTIMATE,
        });
        _session = session;
        _data = new WatchAppData(session);
        _kindCounts = [0, 0, 0, 0];
        _blocks = 0;
        // Everything before the first chosen block.
        enterBlock("Warm-up", BlockKinds.MISC);
        session.start();
    }

    // A lap inside the current block (BACK/LAP).
    function lap() as Void {
        var session = _session;
        if (session == null) { return; }
        session.addLap();
        _lapsInBlock += 1;
        writeData();
    }

    // Ends the current block with a lap and starts a new one of `kind`.
    function newBlock(kind as Number) as Void {
        var session = _session;
        if (session == null) { return; }
        session.addLap();
        enterBlock(nextName(kind), kind);
    }

    function save() as Void {
        var session = _session;
        if (session == null) { return; }
        session.stop();
        session.save();
        _session = null;
        _data = null;
    }

    function discard() as Void {
        var session = _session;
        if (session == null) { return; }
        session.stop();
        session.discard();
        _session = null;
        _data = null;
    }

    // Milliseconds on the activity timer, and in the current block.
    function elapsedMs() as Number {
        var info = Activity.getActivityInfo();
        return (info != null && info.timerTime != null) ? info.timerTime as Number : 0;
    }

    function blockElapsedMs() as Number {
        var ms = elapsedMs() - _blockStartMs;
        return ms > 0 ? ms : 0;
    }

    private function enterBlock(name as String, kind as Number) as Void {
        _blockName = name;
        _blockKind = kind;
        _blockStartMs = elapsedMs();
        _lapsInBlock = 1;
        _blocks += 1;
        writeData();
    }

    private function writeData() as Void {
        var data = _data;
        if (data != null) {
            data.set(SessionTypes.id(_typeIndex), _blockName, BlockKinds.wire(_blockKind));
        }
    }

    // "Drill", then "Drill 2", "Drill 3": the first of a kind needs no number.
    private function nextName(kind as Number) as String {
        _kindCounts[kind] = _kindCounts[kind] + 1;
        var n = _kindCounts[kind];
        var label = BlockKinds.label(kind);
        return n == 1 ? label : label + " " + n.format("%d");
    }
}
