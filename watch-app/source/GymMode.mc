import Toybox.Activity;
import Toybox.ActivityRecording;
import Toybox.Attention;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Position;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

// The gym recording: Garmin Strength, no GPS, no laps.
class GymEngine {
    private var _session as ActivityRecording.Session? = null;
    private var _paused as Boolean = false;

    function isRecording() as Boolean { return _session != null; }
    function isPaused() as Boolean { return _paused; }

    function start() as Void {
        if (_session != null) { return; }
        // GPS has been on since launch for the outdoor modes.
        Position.enableLocationEvents(Position.LOCATION_DISABLE, null);
        var session = ActivityRecording.createSession({
            :name => "Gym",
            :sport => Activity.SPORT_TRAINING,
            :subSport => Activity.SUB_SPORT_STRENGTH_TRAINING,
        });
        _session = session;
        _paused = false;
        session.start();
    }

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

    function save() as Void {
        var session = _session;
        if (session == null) { return; }
        if (!_paused) { session.stop(); }
        session.save();
        _session = null;
    }

    function discard() as Void {
        var session = _session;
        if (session == null) { return; }
        if (!_paused) { session.stop(); }
        session.discard();
        _session = null;
    }

    function elapsedMs() as Number {
        var info = Activity.getActivityInfo();
        return (info != null && info.timerTime != null) ? info.timerTime as Number : 0;
    }
}

class GymView extends WatchUi.View {
    private var _engine as GymEngine;
    private var _rest as GymRest;
    private var _tick as GymTick;
    private var _timer as Timer.Timer = new Timer.Timer();
    private const J = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;

    function initialize(engine as GymEngine, rest as GymRest, tick as GymTick) {
        View.initialize();
        _engine = engine;
        _rest = rest;
        _tick = tick;
    }

    // Left running under the menu, so a rest still ends and buzzes on time.
    function onShow() as Void {
        _timer.stop();
        _timer.start(method(:tick), 250, true);
    }

    function tick() as Void {
        if (!_engine.isRecording()) {
            _timer.stop();
            return;
        }
        if (_rest.tick()) { buzz(); }
        if (_tick.tick()) { buzzFailed(); }
        WatchUi.requestUpdate();
    }

    private function buzz() as Void {
        if (Attention has :vibrate) {
            Attention.vibrate([new Attention.VibeProfile(50, 1000),
                new Attention.VibeProfile(0, 300), new Attention.VibeProfile(50, 1000)]);
        }
    }

    // Short hard pulses, unlike the rest's two long ones.
    private function buzzFailed() as Void {
        if (Attention has :vibrate) {
            var on = new Attention.VibeProfile(100, 150);
            var off = new Attention.VibeProfile(0, 100);
            Attention.vibrate([on, off, on, off, on, off, on]);
        }
    }

    private function failedScreen(dc as Graphics.Dc, cx as Number) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_DK_RED);
        dc.clear();
        text(dc, cx, 130, Graphics.FONT_LARGE, Graphics.COLOR_WHITE, "NOT TICKED");
        text(dc, cx, 205, Graphics.FONT_XTINY, Graphics.COLOR_WHITE, _tick.reason);
        // Silence usually means Callahan was swiped closed: iOS will not
        // restart it for the watch, so only opening it brings the link back.
        var refused = _tick.reason.equals("Phone refused it");
        text(dc, cx, 275, Graphics.FONT_SMALL, Graphics.COLOR_WHITE, refused ? "Tick it on" : "Open Callahan");
        text(dc, cx, 320, Graphics.FONT_SMALL, Graphics.COLOR_WHITE, refused ? "the phone" : "on the phone");
        text(dc, cx, 400, Graphics.FONT_XTINY, Graphics.COLOR_WHITE, "BACK to close");
    }

    private function text(dc as Graphics.Dc, x as Number, y as Number, font as Graphics.FontType,
            colour as Number, value as String) as Void {
        dc.setColor(colour, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x, y, font, value, J);
    }

    // The first of these fonts the text fits within `width`.
    private function fit(dc as Graphics.Dc, value as String, width as Number) as Graphics.FontType {
        if (dc.getTextWidthInPixels(value, Graphics.FONT_LARGE) <= width) { return Graphics.FONT_LARGE; }
        if (dc.getTextWidthInPixels(value, Graphics.FONT_SMALL) <= width) { return Graphics.FONT_SMALL; }
        if (dc.getTextWidthInPixels(value, Graphics.FONT_TINY) <= width) { return Graphics.FONT_TINY; }
        return Graphics.FONT_XTINY;
    }

    private function nameFont(dc as Graphics.Dc, name as String) as Graphics.FontType {
        if (dc.getTextWidthInPixels(name, Graphics.FONT_SMALL) <= 260) { return Graphics.FONT_SMALL; }
        if (dc.getTextWidthInPixels(name, Graphics.FONT_TINY) <= 260) { return Graphics.FONT_TINY; }
        return Graphics.FONT_XTINY;
    }

    // "102.5 kg" as a big number with a small unit; anything else as text.
    private function load(dc as Graphics.Dc, x as Number, y as Number, value as String,
            font as Graphics.FontType) as Void {
        var unit = value.find(" kg");
        var number = unit == null ? value : value.substring(0, unit) as String;
        if (unit == null || !GymText.isNumeric(number)) {
            text(dc, x, y, fit(dc, value, 260), Graphics.COLOR_WHITE, value);
            return;
        }
        var w = dc.getTextWidthInPixels(number, font);
        var u = dc.getTextWidthInPixels("kg", Graphics.FONT_XTINY);
        var left = x - (w + 8 + u) / 2;
        text(dc, left + w / 2, y, font, Graphics.COLOR_WHITE, number);
        text(dc, left + w + 8 + u / 2, y + 8, Graphics.FONT_XTINY, Graphics.COLOR_LT_GRAY, "kg");
    }

    private function repsText(dc as Graphics.Dc, x as Number, y as Number, value as String,
            font as Graphics.FontType) as Void {
        text(dc, x, y, GymText.isNumeric(value) ? font : fit(dc, value, 260), Graphics.COLOR_WHITE, value);
    }

    // The clock, unless something needs saying.
    private function header(dc as Graphics.Dc, cx as Number) as Void {
        var banner = null;
        var colour = Graphics.COLOR_RED;
        if (_engine.isPaused()) {
            banner = "PAUSED";
            colour = Graphics.COLOR_YELLOW;
        } else if (_rest.error == GymRest.NO_PHONE || !_tick.connected()) {
            banner = "NO PHONE";
            colour = Graphics.COLOR_ORANGE;
        } else if (_rest.error == GymRest.AUTH) {
            banner = "AUTH EXPIRED";
        } else if (_rest.error == GymRest.SERVER) {
            banner = "SERVER ERROR";
        } else if (_rest.error == GymRest.NOT_SET_UP) {
            banner = "NOT SET UP";
        } else if (_tick.appSilent) {
            banner = "NO APP REPLY";
            colour = Graphics.COLOR_ORANGE;
        }
        if (banner != null) {
            text(dc, cx, 40, Graphics.FONT_XTINY, colour, banner);
            return;
        }
        var clock = System.getClockTime();
        text(dc, cx, 40, Graphics.FONT_TINY, Graphics.COLOR_WHITE,
            clock.hour.format("%d") + ":" + clock.min.format("%02d"));
    }

    // Positions are for the FR965's 454 px face.
    function onUpdate(dc as Graphics.Dc) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        var cx = dc.getWidth() / 2;
        if (_tick.status == GymTick.FAILED) {
            failedScreen(dc, cx);
            return;
        }
        var info = Activity.getActivityInfo();
        var hr = (info != null && info.currentHeartRate != null) ? info.currentHeartRate as Number : null;
        HeartGauge.draw(dc, hr);
        header(dc, cx);
        var elapsed = Fmt.clock(_engine.elapsedMs());
        text(dc, cx - 62, 408, Graphics.FONT_XTINY, Graphics.COLOR_RED,
            hr != null ? "HR " + hr.format("%d") : "HR --");
        text(dc, cx + 62, 408, Graphics.FONT_XTINY, Graphics.COLOR_LT_GRAY, elapsed);

        if (_rest.state == GymRest.IDLE) {
            text(dc, cx, 110, Graphics.FONT_SMALL, Graphics.COLOR_GREEN, "Gym");
            text(dc, cx, 215, Graphics.FONT_NUMBER_HOT, Graphics.COLOR_WHITE, elapsed);
            text(dc, cx, 322, Graphics.FONT_XTINY, Graphics.COLOR_LT_GRAY, "Waiting for first set");
            return;
        }
        if (_rest.state == GymRest.DONE) {
            text(dc, cx, 150, Graphics.FONT_LARGE, Graphics.COLOR_GREEN, _rest.doneLabel);
            text(dc, cx, 238, Graphics.FONT_NUMBER_MEDIUM, Graphics.COLOR_WHITE, elapsed);
            text(dc, cx, 320, Graphics.FONT_XTINY, Graphics.COLOR_LT_GRAY, "START to save");
            return;
        }

        var resting = _rest.state == GymRest.REST;
        var reps = _rest.reps;
        var weight = _rest.weight;
        text(dc, cx, resting ? 80 : 88, nameFont(dc, _rest.exercise), Graphics.COLOR_GREEN, _rest.exercise);
        if (resting && _rest.breatherRest) {
            text(dc, cx, 118, Graphics.FONT_XTINY, Graphics.COLOR_ORANGE, "Breather · " + _rest.position);
        } else {
            text(dc, cx, resting ? 118 : 128, Graphics.FONT_XTINY, Graphics.COLOR_LT_GRAY, _rest.position);
        }

        if (resting) {
            // Round up, so 0:00 only shows when the rest is over.
            text(dc, cx, 184, Graphics.FONT_NUMBER_HOT, Graphics.COLOR_ORANGE, Fmt.clock(_rest.leftMs() + 999));
            dc.setColor(Graphics.COLOR_DK_GRAY, Graphics.COLOR_TRANSPARENT);
            dc.drawLine(100, 240, 354, 240);
            if (reps.length() == 0) {
                load(dc, cx, 308, weight, Graphics.FONT_NUMBER_MEDIUM);
            } else {
                repsText(dc, cx, 288, reps, Graphics.FONT_NUMBER_MEDIUM);
                if (weight.length() == 0) {
                    text(dc, cx, 358, Graphics.FONT_XTINY, Graphics.COLOR_LT_GRAY, "bodyweight");
                } else {
                    load(dc, cx, 358, weight, Graphics.FONT_LARGE);
                }
            }
            // Beside the buttons that do them.
            text(dc, 48, 227, Graphics.FONT_XTINY, Graphics.COLOR_LT_GRAY, "+15");
            text(dc, 66, 318, Graphics.FONT_XTINY, Graphics.COLOR_LT_GRAY, "-15");
            text(dc, 374, 358, Graphics.FONT_XTINY, Graphics.COLOR_LT_GRAY, "skip");
            return;
        }

        // Above BACK, only while pressing it would do something. Any lower and a
        // wide weight ("102.5 kg") runs into it.
        if (!_engine.isPaused()) {
            if (_tick.status == GymTick.SENDING) {
                text(dc, 385, 282, Graphics.FONT_XTINY, Graphics.COLOR_LT_GRAY, "ticking...");
            } else if (_tick.status == GymTick.TICKED) {
                text(dc, 392, 282, Graphics.FONT_XTINY, Graphics.COLOR_GREEN, "ticked");
            } else if (_tick.armed() && !_tick.appSilent) {
                text(dc, 396, 282, Graphics.FONT_XTINY, Graphics.COLOR_GREEN, "done");
            }
            // Beside UP, which asks for a breather while a per-side set is on screen.
            if (_tick.breatherStatus == GymTick.B_ASKING) {
                text(dc, 76, 227, Graphics.FONT_XTINY, Graphics.COLOR_LT_GRAY, "starting...");
            } else if (_tick.breatherStatus == GymTick.B_REFUSED) {
                text(dc, 70, 227, Graphics.FONT_XTINY, Graphics.COLOR_ORANGE, "not here");
            } else if (_tick.breatherStatus == GymTick.B_SILENT) {
                text(dc, 70, 227, Graphics.FONT_XTINY, Graphics.COLOR_ORANGE, "no reply");
            } else if (_tick.breatherArmed() && !_tick.appSilent) {
                text(dc, 70, 227, Graphics.FONT_XTINY, Graphics.COLOR_LT_GRAY, "breather");
            }
        }

        // Rest over: reps first, weight second.
        if (reps.length() == 0) {
            load(dc, cx, 240, weight, Graphics.FONT_NUMBER_HOT);
        } else {
            repsText(dc, cx, 222, reps, Graphics.FONT_NUMBER_THAI_HOT);
            if (weight.length() == 0) {
                text(dc, cx, 330, Graphics.FONT_SMALL, Graphics.COLOR_LT_GRAY, "bodyweight");
            } else {
                load(dc, cx, 340, weight, Graphics.FONT_NUMBER_MEDIUM);
            }
        }
    }
}

// Buttons are read as keys so a swipe on the touchscreen can't skip or move a
// rest by accident. BACK skips a rest, otherwise marks the set done; it never
// leaves the app.
class GymDelegate extends WatchUi.InputDelegate {
    private var _engine as GymEngine;
    private var _rest as GymRest;
    private var _tick as GymTick;

    function initialize(engine as GymEngine, rest as GymRest, tick as GymTick) {
        InputDelegate.initialize();
        _engine = engine;
        _rest = rest;
        _tick = tick;
    }

    function onKey(event as WatchUi.KeyEvent) as Boolean {
        var key = event.getKey();
        // Any button just closes the failure screen.
        if (_tick.status == GymTick.FAILED) {
            _tick.dismiss();
        } else if (key == WatchUi.KEY_UP) {
            // +15 during a rest; with a set on screen, a breather.
            if (_rest.state == GymRest.REST) {
                adjust(15);
            } else if (!_engine.isPaused()) {
                _tick.breather();
            }
        } else if (key == WatchUi.KEY_DOWN) {
            adjust(-15);
        } else if (key == WatchUi.KEY_ENTER) {
            return onSelect();
        } else if (key == WatchUi.KEY_ESC) {
            if (_engine.isPaused()) { return onSelect(); }
            if (_rest.state == GymRest.REST) {
                _rest.skip();
                _tick.restChanged();
            } else {
                _tick.press();
            }
        } else {
            return false;
        }
        WatchUi.requestUpdate();
        return true;
    }

    private function adjust(seconds as Number) as Void {
        if (_rest.state != GymRest.REST) { return; }
        _rest.adjust(seconds);
        _tick.restChanged();
    }

    // Physical keys only. A BehaviorDelegate would turn a tap into SELECT and
    // a swipe into a page change before any touch handler ran, so a wet
    // sleeve could open the menu; an InputDelegate has no touch handlers.

    // As in the other modes, opening the menu does not pause.
    function onSelect() as Boolean {
        if (_tick.status == GymTick.FAILED) {
            _tick.dismiss();
            WatchUi.requestUpdate();
            return true;
        }
        var paused = _engine.isPaused();
        var menu = new WatchUi.Menu2({:title => paused ? "Paused" : "Menu"});
        // BACK closes the menu, so Resume is only listed when paused.
        if (paused) { menu.addItem(new WatchUi.MenuItem("Resume", null, :resume, {})); }
        menu.addItem(new WatchUi.MenuItem("Discard", null, :discard, {}));
        menu.addItem(new WatchUi.MenuItem("Save", null, :save, {}));
        if (!paused) { menu.addItem(new WatchUi.MenuItem("Pause", null, :pause, {})); }
        WatchUi.pushView(menu, new GymMenuDelegate(_engine), WatchUi.SLIDE_UP);
        return true;
    }
}

class GymMenuDelegate extends WatchUi.Menu2InputDelegate {
    private var _engine as GymEngine;

    function initialize(engine as GymEngine) {
        Menu2InputDelegate.initialize();
        _engine = engine;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var id = item.getId();
        if (id == :save) {
            _engine.save();
            WatchUi.popView(WatchUi.SLIDE_IMMEDIATE);
            WatchUi.switchToView(new DoneView("Saved", "Gym"), new DoneDelegate(), WatchUi.SLIDE_UP);
        } else if (id == :discard) {
            WatchUi.pushView(new WatchUi.Confirmation("Discard this session?"),
                new DiscardDelegate(_engine), WatchUi.SLIDE_UP);
        } else {
            if (id == :pause) { _engine.pause(); } else { _engine.resume(); }
            WatchUi.popView(WatchUi.SLIDE_DOWN);
        }
    }
}
