import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Timer;
import Toybox.WatchUi;

// Before recording: UP/DOWN picks the session type, START begins.
class PickView extends WatchUi.View {
    var index as Number = 0;
    private var _gps as GpsStatus;
    private var _timer as Timer.Timer = new Timer.Timer();

    function initialize(engine as BlockEngine, gps as GpsStatus) {
        View.initialize();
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
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy - 110, Graphics.FONT_XTINY, "CALLAHAN", j);
        dc.drawText(cx, cy + 50, Graphics.FONT_XTINY, "UP / DOWN", j);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy, Graphics.FONT_MEDIUM, SessionTypes.label(index), j);
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy + 100, Graphics.FONT_XTINY, _gps.label() + " · START", j);
    }
}

class PickDelegate extends WatchUi.BehaviorDelegate {
    private var _engine as BlockEngine;
    private var _gps as GpsStatus;
    private var _view as PickView;

    function initialize(engine as BlockEngine, gps as GpsStatus, view as PickView) {
        BehaviorDelegate.initialize();
        _engine = engine;
        _gps = gps;
        _view = view;
    }

    function onNextPage() as Boolean { return step(1); }
    function onPreviousPage() as Boolean { return step(-1); }

    function onSelect() as Boolean {
        _engine.start(_view.index);
        var view = new RecordView(_engine, _gps);
        WatchUi.switchToView(view, new RecordDelegate(_engine, _gps, view), WatchUi.SLIDE_UP);
        return true;
    }

    private function step(by as Number) as Boolean {
        var n = SessionTypes.count();
        _view.index = (_view.index + by + n) % n;
        WatchUi.requestUpdate();
        return true;
    }
}
