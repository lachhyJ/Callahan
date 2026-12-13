import Toybox.Activity;
import Toybox.Graphics;
import Toybox.System;
import Toybox.Lang;
import Toybox.Timer;
import Toybox.WatchUi;

// While recording: the current block and its time, the session time, laps.
// BACK/LAP adds a lap in the block; START opens the menu (new block, pause,
// save).
class RecordView extends WatchUi.View {
    // UP/DOWN pages, copied from the native Ultimate data screens:
    // session, current lap, last lap.
    static const PAGES = 3;
    // Pixels between the zone gauge and the page dots.
    static const HR_MAX_WIDTH = 76;
    var page as Number = 0;
    private var _engine as BlockEngine;
    private var _gps as GpsStatus;
    private var _timer as Timer.Timer = new Timer.Timer();

    function initialize(engine as BlockEngine, gps as GpsStatus) {
        View.initialize();
        _engine = engine;
        _gps = gps;
    }

    function onShow() as Void { _timer.start(method(:tick), 1000, true); }
    function onHide() as Void { _timer.stop(); }
    function tick() as Void { WatchUi.requestUpdate(); }

    // Largest font whose text fits the space between the zone gauge and the
    // page dots; three-figure rates clip the biggest one.
    private function hrFont(dc as Graphics.Dc, text as String) as Graphics.FontType {
        var fonts = [Graphics.FONT_NUMBER_MILD, Graphics.FONT_MEDIUM, Graphics.FONT_SMALL, Graphics.FONT_TINY];
        for (var i = 0; i < fonts.size(); i++) {
            if (dc.getTextWidthInPixels(text, fonts[i] as Graphics.FontType) <= HR_MAX_WIDTH) {
                return fonts[i] as Graphics.FontType;
            }
        }
        return Graphics.FONT_TINY;
    }

    // Layout B: heart rate on the left (zone gauge on the edge, bpm beside
    // it), then block line, one big number, and a split row. Block time sits
    // bottom-right on every page. Positions are for the FR965's 454 px face.
    function onUpdate(dc as Graphics.Dc) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        var j = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;
        var info = Activity.getActivityInfo();
        var hr = (info != null && info.currentHeartRate != null) ? info.currentHeartRate as Number : null;
        var gameplay = _engine.isGameplay();

        HeartGauge.draw(dc, hr);
        dc.setColor(Graphics.COLOR_RED, Graphics.COLOR_TRANSPARENT);
        dc.drawText(76, 205, Graphics.FONT_XTINY, "HR", j);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        var hrText = hr != null ? hr.format("%d") : "--";
        dc.drawText(76, 250, hrFont(dc, hrText), hrText, j);
        for (var d = 0; d < PAGES; d++) {
            if (d == page) { dc.fillCircle(126, 205 + d * 22, 5); } else { dc.drawCircle(126, 205 + d * 22, 5); }
        }

        var cx = 278;
        var top = 227;
        var clock = System.getClockTime();
        // Lap (or point) count shares the top line with the clock, so the
        // block name has its line to itself and never clips. The clock is
        // white and a size up: light grey XTINY was hard to read in daylight.
        var count = "Lap " + _engine.lapsInBlock().format("%d");
        var countColour = Graphics.COLOR_LT_GRAY;
        var heading = _engine.blockName();
        var headingColour = _engine.isWarmup() ? Graphics.COLOR_LT_GRAY : Graphics.COLOR_GREEN;
        var headingFont = Graphics.FONT_SMALL;
        if (_engine.isPaused()) {
            countColour = Graphics.COLOR_YELLOW;
            count = "PAUSED";
        }
        if (gameplay) {
            // Whether a point is on is what gets read mid-game, so it takes
            // the heading: green while a point is on, orange between points.
            // The block name doesn't change during a block and moves up.
            var point = _engine.inPoint();
            count = _engine.blockName();
            countColour = Graphics.COLOR_LT_GRAY;
            heading = point ? "POINT " + (_engine.lapsInBlock() / 2).format("%d") : "REST";
            headingColour = point ? Graphics.COLOR_GREEN : Graphics.COLOR_ORANGE;
            if (_engine.isHalfTime()) {
                heading = "HALF TIME";
                headingColour = Graphics.COLOR_BLUE;
            }
            if (_engine.isPaused()) {
                heading = "PAUSED";
                headingColour = Graphics.COLOR_YELLOW;
            }
            headingFont = Graphics.FONT_LARGE;
        }
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(top - 8, 62, Graphics.FONT_TINY, clock.hour.format("%d") + ":" + clock.min.format("%02d"),
            Graphics.TEXT_JUSTIFY_RIGHT | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(countColour, Graphics.COLOR_TRANSPARENT);
        dc.drawText(top + 8, 62, Graphics.FONT_XTINY, count,
            Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(headingColour, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, 108, headingFont, heading, j);

        var label;
        var main;
        var leftLabel;
        var leftValue;
        if (page == 0) {
            label = "TIMER"; main = Fmt.clock(_engine.elapsedMs());
            leftLabel = "DIST"; leftValue = Fmt.km(_engine.distanceM());
        } else if (page == 1 && gameplay) {
            label = _engine.inPoint() ? "THIS POINT" : (_engine.isHalfTime() ? "HALF TIME" : "THIS REST"); main = Fmt.clock(_engine.lapMs());
            leftLabel = "POINTS"; leftValue = _engine.pointsDone().format("%d");
        } else if (page == 1) {
            label = "LAP TIME"; main = Fmt.clock(_engine.lapMs());
            leftLabel = "DIST"; leftValue = Fmt.km(_engine.lapM());
        } else {
            var ms = _engine.lastLapMs();
            var m = _engine.lastLapM();
            label = "LAST LAP"; main = ms != null ? Fmt.clock(ms) : "--";
            leftLabel = "DIST"; leftValue = m != null ? Fmt.km(m) : "--";
        }

        dc.setColor(Graphics.COLOR_PURPLE, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(2);
        dc.drawLine(198, 140, 400, 140);
        dc.drawLine(198, 272, 400, 272);
        dc.drawLine(cx, 282, cx, 372);
        dc.setPenWidth(1);

        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, 168, Graphics.FONT_XTINY, label, j);
        dc.drawText(cx - 62, 300, Graphics.FONT_XTINY, leftLabel, j);
        dc.drawText(cx + 62, 300, Graphics.FONT_XTINY, "BLOCK", j);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, 222, main.length() > 5 ? Graphics.FONT_NUMBER_MILD : Graphics.FONT_NUMBER_MEDIUM, main, j);
        dc.drawText(cx - 62, 338, Graphics.FONT_SMALL, leftValue, j);
        dc.drawText(cx + 62, 338, Graphics.FONT_SMALL, Fmt.clock(_engine.blockElapsedMs()), j);
    }
}

class RecordDelegate extends WatchUi.InputDelegate {
    private var _engine as BlockEngine;
    private var _gps as GpsStatus;
    private var _view as RecordView;

    function initialize(engine as BlockEngine, gps as GpsStatus, view as RecordView) {
        InputDelegate.initialize();
        _engine = engine;
        _gps = gps;
        _view = view;
    }

    // Physical keys only. A BehaviorDelegate would turn a tap into SELECT and
    // a swipe into a page change before any touch handler ran, so a wet
    // sleeve could open the menu; an InputDelegate has no touch handlers.

    function onKey(event as WatchUi.KeyEvent) as Boolean {
        var key = event.getKey();
        if (key == WatchUi.KEY_ENTER) { return onSelect(); }
        if (key == WatchUi.KEY_ESC) { return onBack(); }
        if (key == WatchUi.KEY_DOWN) { return turn(1); }
        if (key == WatchUi.KEY_UP) { return turn(-1); }
        if (key == WatchUi.KEY_MENU) { return onMenu(); }
        return false;
    }

    // BACK is the LAP button while recording, as in a native activity.
    function onBack() as Boolean {
        if (_engine.isPaused()) { return onSelect(); }
        _engine.lap();
        WatchUi.requestUpdate();
        return true;
    }

    private function turn(by as Number) as Boolean {
        var view = _view;
        view.page = (view.page + by + RecordView.PAGES) % RecordView.PAGES;
        WatchUi.requestUpdate();
        return true;
    }

    // Hold UP: takes back the last lap press without pausing.
    function onMenu() as Boolean {
        if (!_engine.isPaused() && _engine.canUndo()) {
            _engine.undoLap();
            Buzz.undone();
            WatchUi.requestUpdate();
        }
        return true;
    }

    // START opens the menu and leaves the timer alone; Pause is an item in it.
    // BACK goes back to the session; while paused the first item resumes.
    function onSelect() as Boolean {
        var menu = new WatchUi.Menu2({:title => _engine.isPaused() ? "Paused" : "Menu"});
        // BACK closes the menu, so Resume is only there when paused, where
        // it is the way back to recording.
        if (_engine.isPaused()) {
            menu.addItem(new WatchUi.MenuItem("Resume", null, :resume, {}));
        }
        if (_engine.isGameplay() && !_engine.isHalfTime()) {
            menu.addItem(new WatchUi.MenuItem("Half time", null, :halfTime, {}));
        }
        for (var i = 0; i < BlockKinds.count(); i++) {
            menu.addItem(new WatchUi.MenuItem("New " + BlockKinds.label(i), null, i, {}));
        }
        menu.addItem(new WatchUi.MenuItem("Discard", null, :discard, {}));
        if (_engine.canUndo()) {
            menu.addItem(new WatchUi.MenuItem("Undo lap", null, :undo, {}));
        }
        menu.addItem(new WatchUi.MenuItem("Save", null, :save, {}));
        if (!_engine.isPaused()) { menu.addItem(new WatchUi.MenuItem("Pause", null, :pause, {})); }
        WatchUi.pushView(menu, new SessionMenuDelegate(_engine, _gps), WatchUi.SLIDE_UP);
        return true;
    }
}

class SessionMenuDelegate extends WatchUi.Menu2InputDelegate {
    private var _engine as BlockEngine;
    private var _gps as GpsStatus;

    function initialize(engine as BlockEngine, gps as GpsStatus) {
        Menu2InputDelegate.initialize();
        _engine = engine;
        _gps = gps;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var id = item.getId();
        if (id instanceof Number) {
            _engine.newBlock(id);
            WatchUi.popView(WatchUi.SLIDE_DOWN);
        } else if (id == :resume) {
            _engine.resume();
            WatchUi.popView(WatchUi.SLIDE_DOWN);
        } else if (id == :pause) {
            _engine.pause();
            WatchUi.popView(WatchUi.SLIDE_DOWN);
        } else if (id == :halfTime) {
            _engine.startHalfTime();
            WatchUi.popView(WatchUi.SLIDE_DOWN);
        } else if (id == :undo) {
            _engine.undoLap();
            _engine.resume();
            WatchUi.popView(WatchUi.SLIDE_DOWN);
        } else if (id == :save) {
            var summary = _engine.typeLabel() + "\n"
                + _engine.blocks().format("%d") + (_engine.blocks() == 1 ? " block" : " blocks");
            _engine.save();
            WatchUi.popView(WatchUi.SLIDE_IMMEDIATE);
            WatchUi.switchToView(new DoneView("Saved", summary), new DoneDelegate(), WatchUi.SLIDE_UP);
        } else if (id == :discard) {
            WatchUi.pushView(new WatchUi.Confirmation("Discard this session?"),
                new DiscardDelegate(_engine), WatchUi.SLIDE_UP);
        }
    }
}

class DiscardDelegate extends WatchUi.ConfirmationDelegate {
    private var _engine as BlockEngine or GymEngine;

    function initialize(engine as BlockEngine or GymEngine) {
        ConfirmationDelegate.initialize();
        _engine = engine;
    }

    function onResponse(response as WatchUi.Confirm) as Boolean {
        if (response == WatchUi.CONFIRM_YES) {
            // Nothing left to show: a discarded session closes the app.
            _engine.discard();
            System.exit();
        }
        return true;
    }
}

class DoneView extends WatchUi.View {
    private var _title as String;
    private var _detail as String;

    function initialize(title as String, detail as String) {
        View.initialize();
        _title = title;
        _detail = detail;
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        var cx = dc.getWidth() / 2;
        var cy = dc.getHeight() / 2;
        var j = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;
        dc.drawText(cx, cy - 40, Graphics.FONT_MEDIUM, _title, j);
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy + 30, Graphics.FONT_SMALL, _detail, j);
        dc.drawText(cx, cy + 110, Graphics.FONT_XTINY, "BACK to exit", j);
    }
}

class DoneDelegate extends WatchUi.InputDelegate {
    function initialize() { InputDelegate.initialize(); }

    function onKey(event as WatchUi.KeyEvent) as Boolean {
        if (event.getKey() == WatchUi.KEY_ESC) { System.exit(); }
        return false;
    }
}
