import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Timer;
import Toybox.WatchUi;

// Before recording: UP/DOWN picks the session type, a field plan or the gym,
// START begins.
class PickView extends WatchUi.View {
    var index as Number = 0;
    private var _gps as GpsStatus;
    private var _plans as FieldPlanStore;
    private var _timer as Timer.Timer = new Timer.Timer();

    static function count() as Number { return SessionTypes.count() + FieldTypes.count() + 1; }
    // The gym is the last entry.
    function isGym() as Boolean { return index == PickView.count() - 1; }

    function initialize(gps as GpsStatus, plans as FieldPlanStore) {
        View.initialize();
        _gps = gps;
        _plans = plans;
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
        dc.setColor(Graphics.COLOR_DK_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy - 72, Graphics.FONT_XTINY, GeneratedAuthToken.BUILD, j);
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        var gym = isGym();
        var field = gym ? -1 : index - SessionTypes.count();
        dc.drawText(cx, cy + 50, Graphics.FONT_XTINY,
            field >= 0 ? _plans.status(FieldTypes.key(field)) : "UP / DOWN", j);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy, Graphics.FONT_MEDIUM,
            gym ? "Gym" : (field >= 0 ? FieldTypes.label(field) : SessionTypes.label(index)), j);
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        // The GPS mode actually asked for, under the fix quality.
        dc.drawText(cx, cy + 100, Graphics.FONT_XTINY, gym ? "START" : _gps.label() + " · START", j);
        if (!gym) { dc.drawText(cx, cy + 145, Graphics.FONT_XTINY, Gps.mode, j); }
    }
}

class PickDelegate extends WatchUi.InputDelegate {
    private var _engine as BlockEngine;
    private var _gps as GpsStatus;
    private var _plans as FieldPlanStore;
    private var _view as PickView;
    private var _gym as GymEngine;

    function initialize(engine as BlockEngine, gym as GymEngine, gps as GpsStatus,
            plans as FieldPlanStore, view as PickView) {
        InputDelegate.initialize();
        _gym = gym;
        _engine = engine;
        _gps = gps;
        _plans = plans;
        _view = view;
    }

    // Physical keys only. A BehaviorDelegate would turn a tap into SELECT and
    // a swipe into a page change before any touch handler ran, so a wet
    // sleeve could open the menu; an InputDelegate has no touch handlers.

    function onKey(event as WatchUi.KeyEvent) as Boolean {
        var key = event.getKey();
        if (key == WatchUi.KEY_ENTER) { return onSelect(); }
        if (key == WatchUi.KEY_DOWN) { return step(1); }
        if (key == WatchUi.KEY_UP) { return step(-1); }
        return false;
    }

    function onSelect() as Boolean {
        if (_view.isGym()) {
            _gym.start();
            var rest = new GymRest();
            var tick = new GymTick(new PhoneLink(), rest);
            WatchUi.switchToView(new GymView(_gym, rest, tick), new GymDelegate(_gym, rest, tick), WatchUi.SLIDE_UP);
            return true;
        }
        var field = _view.index - SessionTypes.count();
        if (field < 0) {
            _engine.start(_view.index);
            var view = new RecordView(_engine, _gps);
            WatchUi.switchToView(view, new RecordDelegate(_engine, _gps, view), WatchUi.SLIDE_UP);
            return true;
        }
        var plan = _plans.plan(FieldTypes.key(field));
        if (plan == null) {
            _plans.fetch();
            WatchUi.requestUpdate();
        } else if (hasMinimum(plan)) {
            var menu = new WatchUi.Menu2({:title => FieldTypes.label(field)});
            menu.addItem(new WatchUi.MenuItem("Full", null, :full, {}));
            menu.addItem(new WatchUi.MenuItem("Minimum", null, :minimum, {}));
            WatchUi.pushView(menu, new FieldStartDelegate(_engine, plan, field), WatchUi.SLIDE_UP);
        } else {
            FieldStart.go(_engine, plan, field, false);
        }
        return true;
    }

    private function hasMinimum(plan as Dictionary) as Boolean {
        var steps = plan["steps"] as Array;
        for (var i = 0; i < steps.size(); i++) {
            if ((steps[i] as Dictionary)["min"] == true) { return true; }
        }
        return false;
    }

    private function step(by as Number) as Boolean {
        var n = PickView.count();
        _view.index = (_view.index + by + n) % n;
        WatchUi.requestUpdate();
        return true;
    }
}

module FieldStart {
    function go(engine as BlockEngine, plan as Dictionary, field as Number, minimum as Boolean) as Void {
        var runner = new FieldEngine(engine, plan, minimum);
        runner.start(FieldTypes.id(field), FieldTypes.label(field));
        WatchUi.switchToView(new FieldView(engine, runner), new FieldDelegate(engine, runner), WatchUi.SLIDE_UP);
    }
}

class FieldStartDelegate extends WatchUi.Menu2InputDelegate {
    private var _engine as BlockEngine;
    private var _plan as Dictionary;
    private var _field as Number;

    function initialize(engine as BlockEngine, plan as Dictionary, field as Number) {
        Menu2InputDelegate.initialize();
        _engine = engine;
        _plan = plan;
        _field = field;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        WatchUi.popView(WatchUi.SLIDE_IMMEDIATE);
        FieldStart.go(_engine, _plan, _field, item.getId() == :minimum);
    }
}
