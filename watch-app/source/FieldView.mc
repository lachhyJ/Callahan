import Toybox.Activity;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

// A field session: the step, which rep, and either the rest counting down or
// the rep's time. BACK/LAP: rep done / go early. Hold UP: undo that press.
class FieldView extends WatchUi.View {
    private var _engine as BlockEngine;
    private var _field as FieldEngine;
    private var _timer as Timer.Timer = new Timer.Timer();
    private var _choosing as Boolean = false;
    private var _visible as Boolean = false;

    function initialize(engine as BlockEngine, field as FieldEngine) {
        View.initialize();
        _engine = engine;
        _field = field;
    }

    function onShow() as Void {
        _choosing = false;
        _visible = true;
        _timer.stop();
        _timer.start(method(:tick), 250, true);
    }

    // The timer keeps running under the menu, which no longer pauses: rests
    // still end and buzz on time.
    function onHide() as Void { _visible = false; }

    function tick() as Void {
        if (!_engine.isRecording()) {
            _timer.stop();
            return;
        }
        _field.tick();
        if (_field.mode == Field.CHOOSE && _visible && !_choosing && !_engine.isPaused()) {
            _choosing = true;
            pushChoice();
        }
        WatchUi.requestUpdate();
    }

    private function pushChoice() as Void {
        var menu = new WatchUi.Menu2({:title => "Finisher"});
        var options = _field.options();
        for (var i = 0; i < options.size(); i++) {
            menu.addItem(new WatchUi.MenuItem(_field.name(options[i] as Dictionary), null, i, {}));
        }
        menu.addItem(new WatchUi.MenuItem("Skip", null, :skip, {}));
        WatchUi.pushView(menu, new FinisherDelegate(_field), WatchUi.SLIDE_UP);
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        var cx = dc.getWidth() / 2;
        var j = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;
        var info = Activity.getActivityInfo();
        var hr = (info != null && info.currentHeartRate != null) ? info.currentHeartRate as Number : null;
        var clock = System.getClockTime();

        dc.drawText(cx, 44, Graphics.FONT_TINY, clock.hour.format("%d") + ":" + clock.min.format("%02d"), j);

        var step = _field.current();
        var title = step == null ? "Plan done" : _field.name(step);
        dc.setColor(Graphics.COLOR_GREEN, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, 100, Graphics.FONT_SMALL, title, j);

        var state = "";
        var colour = Graphics.COLOR_WHITE;
        var main = Fmt.clock(_field.elapsedMs());
        if (_field.mode == Field.REST) {
            state = _field.ready() ? "READY" : "REST";
            colour = _field.ready() ? Graphics.COLOR_GREEN : Graphics.COLOR_ORANGE;
            // Round up, so the countdown reads 0:00 only when it is over.
            main = Fmt.clock(_field.leftMs() + 999);
        } else if (_field.mode == Field.WORK) {
            state = "GO";
            colour = Graphics.COLOR_GREEN;
            if (_field.workSeconds() > 0) { main = Fmt.clock(_field.leftMs() + 999); }
        } else if (_field.mode == Field.DONE) {
            state = "START to save";
        }
        if (_engine.isPaused()) {
            state = "PAUSED";
            colour = Graphics.COLOR_YELLOW;
        }
        if (step != null && _field.mode != Field.CHOOSE) {
            var n = _field.count();
            var of = n > 1 ? "  " + (_field.rep + 1).format("%d") + "/" + n.format("%d") : "";
            var detail = step["detail"] instanceof String ? step["detail"] as String : "";
            dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
            dc.drawText(cx, 144, Graphics.FONT_XTINY, detail + of, j);
        }
        dc.setColor(colour, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, 194, Graphics.FONT_MEDIUM, state, j);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, 262, Graphics.FONT_NUMBER_HOT, main, j);

        dc.setColor(Graphics.COLOR_RED, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx - 70, 340, Graphics.FONT_SMALL, hr != null ? "HR " + hr.format("%d") : "HR --", j);
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx + 80, 340, Graphics.FONT_SMALL, Fmt.clock(_engine.elapsedMs()), j);
        var next = _field.next();
        if (next != null) {
            dc.drawText(cx, 384, Graphics.FONT_XTINY, "Next: " + _field.name(next), j);
        }
    }
}

class FieldDelegate extends WatchUi.InputDelegate {
    private var _engine as BlockEngine;
    private var _field as FieldEngine;

    function initialize(engine as BlockEngine, field as FieldEngine) {
        InputDelegate.initialize();
        _engine = engine;
        _field = field;
    }

    // Physical keys only. A BehaviorDelegate would turn a tap into SELECT and
    // a swipe into a page change before any touch handler ran, so a wet
    // sleeve could open the menu; an InputDelegate has no touch handlers.

    function onKey(event as WatchUi.KeyEvent) as Boolean {
        var key = event.getKey();
        if (key == WatchUi.KEY_ENTER) { return onSelect(); }
        if (key == WatchUi.KEY_ESC) { return onBack(); }
        if (key == WatchUi.KEY_MENU) { return onMenu(); }
        return false;
    }

    function onBack() as Boolean {
        if (_engine.isPaused()) { return onSelect(); }
        _field.press();
        WatchUi.requestUpdate();
        return true;
    }

    // Hold UP.
    function onMenu() as Boolean {
        if (!_engine.isPaused() && _field.canUndo()) {
            _field.undo();
            Buzz.undone();
            WatchUi.requestUpdate();
        }
        return true;
    }

    // As in RecordView: the menu doesn't pause.
    function onSelect() as Boolean {
        var paused = _engine.isPaused();
        var menu = new WatchUi.Menu2({:title => paused ? "Paused" : "Menu"});
        // BACK closes the menu, so Resume is only listed when paused.
        if (paused) { menu.addItem(new WatchUi.MenuItem("Resume", null, :resume, {})); }
        if (_field.mode != Field.DONE) { menu.addItem(new WatchUi.MenuItem("Skip step", null, :skipStep, {})); }
        menu.addItem(new WatchUi.MenuItem("Discard", null, :discard, {}));
        if (_field.canUndo()) { menu.addItem(new WatchUi.MenuItem("Undo lap", null, :undo, {})); }
        menu.addItem(new WatchUi.MenuItem("Save", null, :save, {}));
        if (!paused) { menu.addItem(new WatchUi.MenuItem("Pause", null, :pause, {})); }
        WatchUi.pushView(menu, new FieldMenuDelegate(_engine, _field), WatchUi.SLIDE_UP);
        return true;
    }
}

class FieldMenuDelegate extends WatchUi.Menu2InputDelegate {
    private var _engine as BlockEngine;
    private var _field as FieldEngine;

    function initialize(engine as BlockEngine, field as FieldEngine) {
        Menu2InputDelegate.initialize();
        _engine = engine;
        _field = field;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var id = item.getId();
        if (id == :save) {
            var summary = _engine.typeLabel();
            _engine.save();
            WatchUi.popView(WatchUi.SLIDE_IMMEDIATE);
            WatchUi.switchToView(new DoneView("Saved", summary), new DoneDelegate(), WatchUi.SLIDE_UP);
        } else if (id == :discard) {
            WatchUi.pushView(new WatchUi.Confirmation("Discard this session?"),
                new DiscardDelegate(_engine), WatchUi.SLIDE_UP);
        } else if (id == :pause) {
            _engine.pause();
            WatchUi.popView(WatchUi.SLIDE_DOWN);
        } else {
            _engine.resume();
            if (id == :undo) { _field.undo(); }
            if (id == :skipStep) { _field.skipStep(); }
            WatchUi.popView(WatchUi.SLIDE_DOWN);
        }
    }
}

// Backing out takes back the press that finished the last rep, so a mistaken
// LAP can't cost the finisher; with no press to take back it counts as Skip.
class FinisherDelegate extends WatchUi.Menu2InputDelegate {
    private var _field as FieldEngine;

    function initialize(field as FieldEngine) {
        Menu2InputDelegate.initialize();
        _field = field;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var id = item.getId();
        _field.choose(id instanceof Number ? _field.options()[id] as Dictionary : null);
        WatchUi.popView(WatchUi.SLIDE_DOWN);
    }

    function onBack() as Void {
        if (_field.canUndo()) {
            _field.undo();
            Buzz.undone();
        } else {
            _field.choose(null);
        }
        WatchUi.popView(WatchUi.SLIDE_DOWN);
    }
}
