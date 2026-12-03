import Toybox.Activity;
import Toybox.Graphics;
import Toybox.System;
import Toybox.Lang;
import Toybox.Timer;
import Toybox.WatchUi;

// While recording: the current block and its time, the session time, laps.
// BACK/LAP adds a lap in the block; START opens the menu (new block, save).
class RecordView extends WatchUi.View {
    // UP/DOWN pages, copied from the native Ultimate data screens:
    // session, current lap, last lap.
    static const PAGES = 3;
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

    function onUpdate(dc as Graphics.Dc) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        var cx = dc.getWidth() / 2;
        var cy = dc.getHeight() / 2;
        var j = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;
        var info = Activity.getActivityInfo();
        var hr = (info != null && info.currentHeartRate != null) ? info.currentHeartRate as Number : null;

        HeartGauge.draw(dc, hr);

        var clock = System.getClockTime();
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy - 150, Graphics.FONT_XTINY,
            clock.hour.format("%d") + ":" + clock.min.format("%02d"), j);
        dc.setColor(Graphics.COLOR_GREEN, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy - 108, Graphics.FONT_SMALL,
            _engine.blockName() + "  ·  Lap " + _engine.lapsInBlock().format("%d"), j);

        var label;
        var time;
        var dist;
        if (page == 0) {
            label = "TIMER";
            time = Fmt.clock(_engine.elapsedMs());
            dist = Fmt.km(_engine.distanceM());
        } else if (page == 1) {
            label = "LAP";
            time = Fmt.clock(_engine.lapMs());
            dist = Fmt.km(_engine.lapM());
        } else {
            label = "LAST LAP";
            var ms = _engine.lastLapMs();
            var m = _engine.lastLapM();
            time = ms != null ? Fmt.clock(ms) : "--";
            dist = m != null ? Fmt.km(m) : "--";
        }

        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy - 62, Graphics.FONT_XTINY, label, j);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy - 8, Graphics.FONT_NUMBER_MEDIUM, time, j);
        dc.drawText(cx, cy + 62, Graphics.FONT_NUMBER_MILD, dist, j);
        dc.setColor(Graphics.COLOR_RED, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy + 128, Graphics.FONT_SMALL,
            (hr != null ? hr.format("%d") : "--") + " bpm", j);
    }
}

class RecordDelegate extends WatchUi.BehaviorDelegate {
    private var _engine as BlockEngine;
    private var _gps as GpsStatus;
    private var _view as RecordView;

    function initialize(engine as BlockEngine, gps as GpsStatus, view as RecordView) {
        BehaviorDelegate.initialize();
        _engine = engine;
        _gps = gps;
        _view = view;
    }

    // BACK is the LAP button while recording, as in a native activity.
    function onBack() as Boolean {
        _engine.lap();
        WatchUi.requestUpdate();
        return true;
    }

    function onNextPage() as Boolean { return turn(1); }
    function onPreviousPage() as Boolean { return turn(-1); }

    private function turn(by as Number) as Boolean {
        var view = _view;
        view.page = (view.page + by + RecordView.PAGES) % RecordView.PAGES;
        WatchUi.requestUpdate();
        return true;
    }

    function onSelect() as Boolean {
        var menu = new WatchUi.Menu2({:title => "Session"});
        for (var i = 0; i < BlockKinds.count(); i++) {
            menu.addItem(new WatchUi.MenuItem("New " + BlockKinds.label(i), null, i, {}));
        }
        menu.addItem(new WatchUi.MenuItem("Resume", null, :resume, {}));
        menu.addItem(new WatchUi.MenuItem("Save", null, :save, {}));
        menu.addItem(new WatchUi.MenuItem("Discard", null, :discard, {}));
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
            WatchUi.popView(WatchUi.SLIDE_DOWN);
        } else if (id == :save) {
            var summary = SessionTypes.label(_engine.typeIndex()) + "\n"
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
    private var _engine as BlockEngine;

    function initialize(engine as BlockEngine) {
        ConfirmationDelegate.initialize();
        _engine = engine;
    }

    function onResponse(response as WatchUi.Confirm) as Boolean {
        if (response == WatchUi.CONFIRM_YES) {
            _engine.discard();
            // The confirmation pops itself; then the menu, then show the result.
            WatchUi.popView(WatchUi.SLIDE_IMMEDIATE);
            WatchUi.switchToView(new DoneView("Discarded", ""), new DoneDelegate(), WatchUi.SLIDE_UP);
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

class DoneDelegate extends WatchUi.BehaviorDelegate {
    function initialize() { BehaviorDelegate.initialize(); }

    function onBack() as Boolean {
        System.exit();
    }
}
