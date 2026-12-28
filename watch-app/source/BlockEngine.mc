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
    private var _typeId as Number = 0;
    private var _typeLabel as String = "";
    // Set by a field plan: 1 work, 2 rest. Null leaves the gameplay rule.
    private var _fieldPhase as Number? = null;
    private var _blockName as String = "";
    private var _blockKind as Number = BlockKinds.MISC;
    private var _blockStartMs as Number = 0;
    private var _lapsInBlock as Number = 1;
    private var _blocks as Number = 0;
    private var _kindCounts as Array<Number> = [0, 0, 0, 0];
    // Lap figures for the data pages: where the current lap started, and the
    // last finished lap. Kept here because Activity.Info has no lap fields.
    private var _lapStartMs as Number = 0;
    private var _lapStartM as Float = 0.0;
    private var _lastLapMs as Number? = null;
    private var _lastLapM as Float? = null;

    private var _paused as Boolean = false;
    // Half time is a lap inside the gameplay block, not a block of its own.
    private var _halfTime as Boolean = false;

    // One level of undo for the lap button. The recording keeps the lap that
    // was pressed (a Connect IQ app can't delete one), so undo restores the
    // watch's own figures and marks the lap now running as continuing the
    // previous one; the sync merges the two.
    private var _canUndo as Boolean = false;
    private var _joined as Boolean = false;
    private var _undoLapsInBlock as Number = 1;
    private var _undoHalfTime as Boolean = false;
    private var _undoLapStartMs as Number = 0;
    private var _undoLapStartM as Float = 0.0;
    private var _undoLastMs as Number? = null;
    private var _undoLastM as Float? = null;

    function isRecording() as Boolean { return _session != null; }
    function isPaused() as Boolean { return _paused; }
    function typeLabel() as String { return _typeLabel; }
    function blockName() as String { return _blockName; }
    function lapsInBlock() as Number { return _lapsInBlock; }
    function blocks() as Number { return _blocks; }
    function isGameplay() as Boolean { return BlockKinds.wire(_blockKind).equals("gameplay"); }
    // In a gameplay block laps alternate: the first is the line-up before the
    // first point (rest), then point, rest, point... The player presses at the
    // start and the end of every point.
    function inPoint() as Boolean { return isGameplay() && !_halfTime && _lapsInBlock % 2 == 0; }
    function isHalfTime() as Boolean { return _halfTime; }
    function pointsDone() as Number { return (_lapsInBlock - 1) / 2; }
    function isWarmup() as Boolean { return _blocks == 1; }

    function start(typeIndex as Number) as Void {
        // Everything before the first chosen block.
        startRecording(SessionTypes.id(typeIndex), SessionTypes.label(typeIndex),
            "Warm-up", BlockKinds.MISC, null);
    }

    function startRecording(typeId as Number, label as String, firstBlock as String,
            kind as Number, fieldPhase as Number?) as Void {
        if (_session != null) { return; }
        _typeId = typeId;
        _typeLabel = label;
        _fieldPhase = fieldPhase;
        var session = ActivityRecording.createSession({
            :name => label,
            :sport => Activity.SPORT_DISC_GOLF,
            :subSport => Activity.SUB_SPORT_ULTIMATE,
        });
        _session = session;
        _data = new WatchAppData(session);
        _kindCounts = [0, 0, 0, 0];
        _blocks = 0;
        _lapStartMs = 0;
        _lapStartM = 0.0;
        _lastLapMs = null;
        _lastLapM = null;
        enterBlock(firstBlock, kind);
        _paused = false;
        session.start();
    }

    // Stops the activity timer, as START does in a native activity. The
    // recording stays open until Resume, Save or Discard.
    function pause() as Void {
        var session = _session;
        if (session == null || _paused) { return; }
        session.stop();
        _paused = true;
    }

    function resume() as Void {
        var session = _session;
        if (session == null || !_paused) { return; }
        session.start();
        _paused = false;
    }

    // A lap inside the current block (BACK/LAP). At half time it ends the
    // break, and the next lap is always a rest.
    function lap() as Void {
        if (_paused) { return; }
        pressLap(false);
    }

    function startHalfTime() as Void {
        if (!isGameplay() || _halfTime) { return; }
        resume();
        pressLap(true);
    }

    private function pressLap(startsHalfTime as Boolean) as Void {
        var session = _session;
        if (session == null) { return; }
        _undoLapsInBlock = _lapsInBlock;
        _undoHalfTime = _halfTime;
        _undoLapStartMs = _lapStartMs;
        _undoLapStartM = _lapStartM;
        _undoLastMs = _lastLapMs;
        _undoLastM = _lastLapM;
        session.addLap();
        closeLap();
        if (startsHalfTime) {
            _halfTime = true;
        } else if (_halfTime) {
            _halfTime = false;
            // Rests are the odd laps; the half-time lap isn't counted.
            if (_lapsInBlock % 2 == 0) { _lapsInBlock += 1; }
        } else {
            _lapsInBlock += 1;
        }
        _canUndo = true;
        _joined = false;
        writeData();
    }

    function canUndo() as Boolean { return _canUndo; }

    // Takes back the last lap press: the figures go back as if it hadn't
    // happened, and the lap running now is flagged as joining the one before.
    function undoLap() as Void {
        if (!canUndo()) { return; }
        _lapStartMs = _undoLapStartMs;
        _lapStartM = _undoLapStartM;
        _lastLapMs = _undoLastMs;
        _lastLapM = _undoLastM;
        _lapsInBlock = _undoLapsInBlock;
        _halfTime = _undoHalfTime;
        _canUndo = false;
        _joined = true;
        writeData();
    }

    // Ends the current block with a lap and starts a new one of `kind`.
    function newBlock(kind as Number) as Void {
        var session = _session;
        if (session == null) { return; }
        resume();
        session.addLap();
        closeLap();
        _canUndo = false;
        _joined = false;
        enterBlock(nextName(kind), kind);
    }

    // A field plan's lap boundary: closes the lap and starts the next one
    // under this step name and phase.
    function mark(name as String, kind as Number, phase as Number) as Void {
        var session = _session;
        if (session == null) { return; }
        session.addLap();
        closeLap();
        _joined = false;
        _canUndo = false;
        _fieldPhase = phase;
        if (name.equals(_blockName)) {
            _lapsInBlock += 1;
            writeData();
        } else {
            enterBlock(name, kind);
        }
    }

    // The figures before a lap boundary, and putting them back (field undo).
    function snapshot() as Array {
        return [_blockName, _blockKind, _blockStartMs, _lapsInBlock, _blocks,
            _lapStartMs, _lapStartM, _lastLapMs, _lastLapM, _fieldPhase];
    }

    function restore(s as Array) as Void {
        _blockName = s[0] as String;
        _blockKind = s[1] as Number;
        _blockStartMs = s[2] as Number;
        _lapsInBlock = s[3] as Number;
        _blocks = s[4] as Number;
        _lapStartMs = s[5] as Number;
        _lapStartM = s[6] as Float;
        _lastLapMs = s[7] as Number?;
        _lastLapM = s[8] as Float?;
        _fieldPhase = s[9] as Number?;
        _joined = true;
        writeData();
    }

    function save() as Void {
        var session = _session;
        if (session == null) { return; }
        if (!_paused) { session.stop(); }
        session.save();
        _session = null;
        _data = null;
    }

    function discard() as Void {
        var session = _session;
        if (session == null) { return; }
        if (!_paused) { session.stop(); }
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

    function distanceM() as Float {
        var info = Activity.getActivityInfo();
        return (info != null && info.elapsedDistance != null) ? info.elapsedDistance as Float : 0.0;
    }

    function lapMs() as Number { var ms = elapsedMs() - _lapStartMs; return ms > 0 ? ms : 0; }
    function lapM() as Float { var m = distanceM() - _lapStartM; return m > 0 ? m : 0.0; }
    function lastLapMs() as Number? { return _lastLapMs; }
    function lastLapM() as Float? { return _lastLapM; }

    private function closeLap() as Void {
        var now = elapsedMs();
        var dist = distanceM();
        _lastLapMs = now - _lapStartMs;
        _lastLapM = dist - _lapStartM;
        _lapStartMs = now;
        _lapStartM = dist;
    }

    private function enterBlock(name as String, kind as Number) as Void {
        _blockName = name;
        _blockKind = kind;
        _blockStartMs = elapsedMs();
        _lapsInBlock = 1;
        _halfTime = false;
        _blocks += 1;
        _joined = false;
        writeData();
    }

    private function writeData() as Void {
        var data = _data;
        if (data != null) {
            var phase = _fieldPhase;
            if (phase == null) { phase = !isGameplay() ? 0 : (_halfTime ? 3 : (inPoint() ? 1 : 2)); }
            data.set(_typeId, _blockName, BlockKinds.wire(_blockKind), _joined, phase);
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
