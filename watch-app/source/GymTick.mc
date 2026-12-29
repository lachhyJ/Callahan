import Toybox.Lang;
import Toybox.System;
import Toybox.Time;

// Marking the current set done from the watch. The phone app does the ticking:
// this sends it the set on screen over Bluetooth and waits for the answer. The
// next rest then arrives through GymRest's polling like any other.
//
// Messages out: {"cmd" => "done", "id", "ex", "set", "of", "at"},
// {"cmd" => "rest", "ex", "set", "of", "left"}, {"cmd" => "breather", "id", "ex", "set", "of"} and
// {"cmd" => "ping", "left"} ("left" in ms, -1 with no rest running) and {"cmd" => "buzzed", "vibe", "dnd"}. In: {"cmd" => "done", "id", "ok"}, {"cmd" => "breather", "id", "ok"} and {"cmd" => "pong"}.
// "ex", "set" and "of" name the slot, so the phone can refuse a press for a set
// it has already moved past.
class GymTick {
    static const NONE = 0;
    static const SENDING = 1;
    static const TICKED = 2;
    static const FAILED = 3;

    // A breather asked for with UP. Kept apart from `status`: a refused breather
    // is a line of text for a moment, not the red "NOT TICKED" screen.
    static const B_NONE = 0;
    static const B_ASKING = 1;
    static const B_REFUSED = 2;
    static const B_SILENT = 3;
    private const B_SHOWN_MS = 2000;

    private const REPLY_MS = 8000;
    // A late press of "skip" must not tick the next set.
    private const AFTER_REST_MS = 2000;
    private const PING_EVERY_MS = 15000;
    // Each ping carries the countdown on screen for the phone's log.
    private const PING_RESTING_MS = 6000;
    private const PING_REPLY_MS = 5000;

    var status as Number = NONE;
    var reason as String = "";
    // The last ping went unanswered.
    var appSilent as Boolean = false;
    var breatherStatus as Number = B_NONE;

    private var _link as PhoneLink;
    private var _rest as GymRest;
    private var _id as Number = 0;
    private var _sentMs as Number = 0;
    private var _slot as Number = 0;
    private var _sentSet as String = "";
    private var _pingMs as Number? = null;
    private var _awaitingPong as Boolean = false;
    private var _justFailed as Boolean = false;
    private var _breatherId as Number = 0;
    private var _breatherMs as Number = 0;

    function initialize(link as PhoneLink, rest as GymRest) {
        _link = link;
        _rest = rest;
        link.listen(method(:onMessage), method(:onSendFailed));
    }

    function connected() as Boolean { return _link.connected(); }

    // The set on screen can be ticked from here: it shows reps (timed holds and
    // sets with no target stay on the phone).
    private function tickable() as Boolean {
        return _rest.state == GymRest.READY && _rest.reps.length() > 0;
    }

    // BACK will send a tick if pressed now.
    function armed() as Boolean {
        var ended = _rest.restEndedMs;
        return tickable() && status == NONE && connected()
            && (ended == null || System.getTimer() - ended >= AFTER_REST_MS);
    }

    function press() as Void {
        if (!armed()) { return; }
        status = SENDING;
        _id += 1;
        _sentMs = System.getTimer();
        _sentSet = setKey();
        _link.send({
            "cmd" => "done",
            "id" => _id,
            "ex" => _rest.phoneExercise,
            "set" => _rest.setNumber,
            "of" => _rest.totalSets,
            "at" => Time.now().value(),
        }, true);
    }

    // UP will ask for a breather if pressed now: the set on screen can be ticked
    // from here and the phone has said it is per-side work.
    function breatherArmed() as Boolean {
        return _rest.breather && breatherStatus == B_NONE && armed();
    }

    // UP with a set on screen. The phone starts the breather, so the watch hears
    // of it as it hears of any rest, through GymRest's polling.
    function breather() as Void {
        if (!breatherArmed()) { return; }
        breatherStatus = B_ASKING;
        _breatherId += 1;
        _breatherMs = System.getTimer();
        _link.send({
            "cmd" => "breather",
            "id" => _breatherId,
            "ex" => _rest.phoneExercise,
            "set" => _rest.setNumber,
            "of" => _rest.totalSets,
        }, true);
    }

    private function breatherEnded(result as Number) as Void {
        breatherStatus = result;
        _breatherMs = System.getTimer();
    }

    private function setKey() as String {
        return _rest.phoneExercise + " " + _rest.setNumber + "/" + _rest.totalSets;
    }

    // The rest was moved or skipped here. The server is told as before; this
    // wakes the phone at once so its beep and lock screen card follow. The time
    // now left is sent, not the +-15, so hearing it twice changes nothing.
    function restChanged() as Void {
        if (!connected()) { return; }
        _link.send({
            "cmd" => "rest",
            "ex" => _rest.phoneExercise,
            "set" => _rest.setNumber,
            "of" => _rest.totalSets,
            "left" => _rest.state == GymRest.REST ? _rest.leftMs() : 0,
        }, false);
    }

    // The watch has just buzzed for the end of a rest. For the phone's log only,
    // with the settings that would have swallowed it.
    function buzzed() as Void {
        if (!connected()) { return; }
        var settings = System.getDeviceSettings();
        var message = {"cmd" => "buzzed", "vibe" => settings.vibrateOn};
        if (settings has :doNotDisturb) { message["dnd"] = settings.doNotDisturb; }
        _link.send(message, false);
    }

    function dismiss() as Void {
        if (status == FAILED) { status = NONE; }
    }

    // Call a few times a second. True once when a tick has just failed.
    function tick() as Boolean {
        var now = System.getTimer();
        // The workout moved on: whatever was said about the old set is over. A
        // failure stays up until pressed away, unless a rest shows the tick
        // landed after all. A tick in flight outlives a re-send of the same set.
        if (_rest.slot != _slot) {
            _slot = _rest.slot;
            var resent = status == SENDING && _rest.state == GymRest.READY && setKey().equals(_sentSet);
            if (!resent && (status != FAILED || _rest.state == GymRest.REST)) { status = NONE; }
            _pingMs = null;
        }
        if (status == SENDING && now - _sentMs >= REPLY_MS) { fail("No reply from phone"); }

        if (breatherStatus == B_ASKING) {
            // Agreed: the rest arrives next poll, and the label goes with it.
            if (_rest.state == GymRest.REST) {
                breatherStatus = B_NONE;
            } else if (now - _breatherMs >= REPLY_MS) {
                breatherEnded(B_SILENT);
            }
        } else if (breatherStatus != B_NONE && now - _breatherMs >= B_SHOWN_MS) {
            breatherStatus = B_NONE;
        }

        var last = _pingMs;
        if (_awaitingPong && last != null && now - last >= PING_REPLY_MS) {
            _awaitingPong = false;
            appSilent = true;
        }
        // Pinged through the rest too, so a lost phone shows before it is needed.
        var every = _rest.state == GymRest.REST ? PING_RESTING_MS : PING_EVERY_MS;
        // On every screen, a timed hold included: the phone shows the watch app as
        // closed when the pings stop.
        if (status != SENDING && connected()
                && (last == null || now - last >= every)) {
            _pingMs = now;
            _awaitingPong = true;
            var left = _rest.state == GymRest.REST ? _rest.leftMs() : -1;
            _link.send({"cmd" => "ping", "left" => left}, false);
        }

        var failed = _justFailed;
        _justFailed = false;
        return failed;
    }

    function onMessage(data as Dictionary) as Void {
        // Anything from the phone app proves it is answering.
        appSilent = false;
        _awaitingPong = false;
        var id = data["id"];
        if ("breather".equals(data["cmd"])) {
            if (breatherStatus == B_ASKING && id instanceof Number && id == _breatherId) {
                if (data["ok"] == true) {
                    _rest.expectBreather();
                } else {
                    breatherEnded(B_REFUSED);
                }
            }
            return;
        }
        if (status != SENDING || !(id instanceof Number) || id != _id) { return; }
        if (data["ok"] == true) {
            status = TICKED;
            _rest.pollNow();
        } else {
            fail("Phone refused it");
        }
    }

    function onSendFailed() as Void {
        if (status == SENDING) { fail("Could not send"); }
        if (breatherStatus == B_ASKING) { breatherEnded(B_SILENT); }
    }

    private function fail(why as String) as Void {
        status = FAILED;
        reason = why;
        _justFailed = true;
    }
}
