import Toybox.Attention;
import Toybox.Lang;

// Runs a field plan on top of the recording. Every rep and every rest is its
// own lap, named after the step (phase 1 = work, 2 = rest in the watch app
// data). BACK/LAP finishes a rep, or starts the next one early from a rest.
// A rest that runs out, and a timed rep that ends, move on by themselves.
module Field {
    enum { WORK, REST, CHOOSE, DONE }
}

class FieldEngine {
    private var _rec as BlockEngine;
    private var _steps as Array<Dictionary>;
    var step as Number = 0;
    var rep as Number = 0;
    var mode as Number = Field.WORK;
    // Activity-timer milliseconds when the current rep or rest began, and the
    // current rest's length in seconds (restMax 0 = no upper figure).
    private var _since as Number = 0;
    private var _rest as Number = 0;
    private var _restMax as Number = 0;
    private var _readyBuzzed as Boolean = false;
    private var _undo as Array? = null;

    function initialize(rec as BlockEngine, plan as Dictionary, minimum as Boolean) {
        _rec = rec;
        var all = plan["steps"] as Array;
        _steps = [] as Array<Dictionary>;
        for (var i = 0; i < all.size(); i++) {
            var s = all[i] as Dictionary;
            if (!minimum || s["min"] == true || s["warmup"] == true) { _steps.add(s); }
        }
    }

    function start(typeId as Number, label as String) as Void {
        var first = _steps[0];
        _rec.startRecording(typeId, label, name(first), kind(first), 1);
        step = 0;
        rep = 0;
        mode = first["choose"] != null ? Field.CHOOSE : Field.WORK;
        _since = 0;
    }

    function current() as Dictionary? { return mode == Field.DONE ? null : _steps[step]; }
    function next() as Dictionary? { return step + 1 < _steps.size() ? _steps[step + 1] : null; }
    function count() as Number { var s = current(); return s == null ? 0 : num(s, "count", 1); }
    function elapsedMs() as Number { var ms = _rec.elapsedMs() - _since; return ms > 0 ? ms : 0; }

    // Seconds left of the rest: counts to `rest`, then (for "2 to 3 minutes")
    // on to restMax while `ready` is true.
    function ready() as Boolean { return mode == Field.REST && _restMax > _rest && elapsedMs() >= _rest * 1000; }
    function leftMs() as Number {
        var target = mode == Field.REST ? (ready() ? _restMax : _rest) : workSeconds();
        var left = target * 1000 - elapsedMs();
        return left > 0 ? left : 0;
    }
    function workSeconds() as Number { var s = current(); return s == null ? 0 : num(s, "work", 0); }

    // BACK/LAP.
    function press() as Void {
        if (_rec.isPaused() || mode == Field.CHOOSE) { return; }
        if (mode == Field.DONE) { _rec.lap(); return; }
        remember();
        if (mode == Field.REST) { enterWork(); } else { finishRep(); }
    }

    // Once a second: ends rests and timed reps.
    function tick() as Void {
        if (_rec.isPaused()) { return; }
        if (mode == Field.REST) {
            if (ready() && !_readyBuzzed) {
                _readyBuzzed = true;
                Buzz.ready();
            }
            if (elapsedMs() >= (_restMax > _rest ? _restMax : _rest) * 1000) {
                _undo = null;
                Buzz.go();
                enterWork();
            }
        } else if (mode == Field.WORK && workSeconds() > 0 && elapsedMs() >= workSeconds() * 1000) {
            _undo = null;
            Buzz.stop();
            finishRep();
        }
    }

    // The finisher picked from a "choose" step; null skips it.
    function choose(option as Dictionary?) as Void {
        if (mode != Field.CHOOSE) { return; }
        _undo = null;
        if (option == null) {
            enterStep(step + 1, 0, 0);
            return;
        }
        _steps[step] = option;
        rep = 0;
        mode = Field.WORK;
        _since = _rec.elapsedMs();
        _rec.mark(name(option), kind(option), 1);
    }

    function options() as Array { var s = current(); return s == null ? [] : s["choose"] as Array; }

    // Drops the rest of this step.
    function skipStep() as Void {
        if (mode == Field.DONE) { return; }
        _undo = null;
        enterStep(step + 1, 0, 0);
    }

    function canUndo() as Boolean { return _undo != null; }

    function undo() as Void {
        var u = _undo;
        if (u == null) { return; }
        step = u[0] as Number;
        rep = u[1] as Number;
        mode = u[2] as Number;
        _since = u[3] as Number;
        _rest = u[4] as Number;
        _restMax = u[5] as Number;
        _readyBuzzed = u[6] as Boolean;
        _rec.restore(u[7] as Array);
        _undo = null;
    }

    private function remember() as Void {
        _undo = [step, rep, mode, _since, _rest, _restMax, _readyBuzzed, _rec.snapshot()];
    }

    private function finishRep() as Void {
        var s = _steps[step];
        var done = rep + 1;
        if (done < num(s, "count", 1)) {
            var setSize = num(s, "setSize", 0);
            var rest = (setSize > 0 && done % setSize == 0) ? num(s, "setRest", 0) : num(s, "rest", 0);
            rep = done;
            enterRestOrWork(rest, rest == num(s, "rest", 0) ? num(s, "restMax", 0) : 0);
            return;
        }
        // Last rep: the rest before the next step is the next step's if it
        // rests before every rep, otherwise this one's.
        var following = next();
        if (following == null) {
            enterStep(step + 1, 0, 0);
            return;
        }
        var from = following["before"] == true ? following : s;
        enterStep(step + 1, num(from, "rest", 0), num(from, "restMax", 0));
    }

    private function enterStep(index as Number, rest as Number, restMax as Number) as Void {
        rep = 0;
        _since = _rec.elapsedMs();
        if (index >= _steps.size()) {
            mode = Field.DONE;
            _rec.mark("Misc", BlockKinds.MISC, 0);
            return;
        }
        step = index;
        if (_steps[step]["choose"] != null) {
            mode = Field.CHOOSE;
            _rec.mark("Finisher", BlockKinds.MISC, 2);
            return;
        }
        enterRestOrWork(rest, restMax);
    }

    private function enterRestOrWork(rest as Number, restMax as Number) as Void {
        if (rest <= 0) {
            enterWork();
            return;
        }
        mode = Field.REST;
        _rest = rest;
        _restMax = restMax;
        _readyBuzzed = false;
        _since = _rec.elapsedMs();
        _rec.mark(name(_steps[step]), kind(_steps[step]), 2);
    }

    private function enterWork() as Void {
        mode = Field.WORK;
        _since = _rec.elapsedMs();
        _rec.mark(name(_steps[step]), kind(_steps[step]), 1);
    }

    function name(s as Dictionary) as String { return s["name"] as String; }

    private function kind(s as Dictionary) as Number {
        return s["warmup"] == true ? BlockKinds.MISC : BlockKinds.DRILL;
    }

    function num(s as Dictionary, key as String, otherwise as Number) as Number {
        var v = s[key];
        return v instanceof Number ? v : otherwise;
    }
}

// Distinct vibrations, so a glance isn't needed.
module Buzz {
    // Rest minimum reached: you may go.
    function ready() as Void { play([[100, 700]]); }
    // Rest over: go.
    function go() as Void { play([[100, 500], [0, 200], [100, 500]]); }
    // Timed rep over: stop.
    function stop() as Void { play([[100, 1200]]); }
    // A lap press taken back.
    function undone() as Void { play([[100, 120], [0, 120], [100, 120], [0, 120], [100, 120]]); }
    // Gym rest over.
    function restOver() as Void { play([[50, 1000], [0, 300], [50, 1000]]); }
    // The phone didn't mark the set done. Short hard pulses, unlike the rest's two long ones.
    function failed() as Void { play([[100, 150], [0, 100], [100, 150], [0, 100], [100, 150], [0, 100], [100, 150]]); }

    function play(parts as Array<Array<Number>>) as Void {
        if (!(Attention has :vibrate)) { return; }
        var profile = [] as Array<Attention.VibeProfile>;
        for (var i = 0; i < parts.size(); i++) {
            profile.add(new Attention.VibeProfile(parts[i][0], parts[i][1]));
        }
        Attention.vibrate(profile);
    }
}
