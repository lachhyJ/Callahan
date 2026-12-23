import Toybox.Communications;
import Toybox.Lang;
import Toybox.System;
import Toybox.Time;

// The rest timer as gym mode sees it: polls GET /api/resttimer/current, counts
// down, and sends the watch's own +-15s and skip. No drawing and no buzzing;
// the view does both.
//
// A change made on the phone arrives as a new timer id on the next poll. A
// change made here shows at once and is then confirmed by the server.
class GymRest {
    static const IDLE = 0;
    static const REST = 1;
    static const READY = 2;
    static const DONE = 3;

    static const NO_ERROR = 0;
    static const NO_PHONE = 1;
    static const AUTH = 2;
    static const SERVER = 3;
    static const NOT_SET_UP = 4;

    private const POLL_MS = 3000;
    // A 204 while counting is ambiguous: the server drops a timer ~3s before
    // it ends. Only a 204 with clearly more than that left is a cancel.
    private const AMBIGUOUS_MS = 8000;

    var state as Number = IDLE;
    var error as Number = NO_ERROR;
    var exercise as String = "";
    var reps as String = "";
    var weight as String = "";
    var position as String = "";
    var doneLabel as String = "";
    // The set on screen takes a breather between sides (per-side work), as the
    // phone says. Only then does GymTick offer one.
    var breather as Boolean = false;
    // The rest on screen is a breather the watch asked for, so it can say so.
    var breatherRest as Boolean = false;
    // The set on screen as the phone names it, for GymTick.
    var phoneExercise as String = "";
    var setNumber as Number = 0;
    var totalSets as Number = 0;
    // Goes up each time the server describes a new rest or a new set.
    var slot as Number = 0;
    var restEndedMs as Number? = null;

    private var _timerId as String? = null;
    // The last rest that ended here, so a late answer can't restart it.
    private var _finishedId as String? = null;
    private var _progressId as String? = null;
    // Counted on the watch's own millisecond timer: the server's time left is
    // worked out once, when a timer is first seen.
    private var _endMs as Number = 0;
    private var _lastPollMs as Number? = null;
    private var _polling as Boolean = false;
    // An adjust or skip in flight. Polls are ignored until it answers, as they
    // would describe the timer being replaced.
    private var _acting as Boolean = false;
    private var _actingId as String? = null;
    private var _queuedDelta as Number = 0;
    private var _queuedSkip as Boolean = false;
    // A breather the phone has agreed to: the next rest to appear is it.
    private const EXPECT_BREATHER_MS = 15000;
    private var _expectBreatherUntil as Number? = null;

    function leftMs() as Number {
        var left = _endMs - System.getTimer();
        return left > 0 ? left : 0;
    }

    // Call a few times a second. True when a rest has just run out by itself.
    function tick() as Boolean {
        var finished = false;
        if (state == REST && leftMs() == 0) {
            finish();
            finished = true;
        }
        var now = System.getTimer();
        var last = _lastPollMs;
        if (!_polling && !_acting && (last == null || now - last >= POLL_MS)) {
            _lastPollMs = now;
            poll();
        }
        return finished;
    }

    // +15 or -15 from the buttons.
    function adjust(seconds as Number) as Void {
        if (state != REST) { return; }
        if (leftMs() + seconds * 1000 <= 0) {
            skip();
            return;
        }
        _endMs += seconds * 1000;
        _queuedDelta += seconds;
        sendQueued();
    }

    function skip() as Void {
        if (state != REST) { return; }
        finish();
        _queuedDelta = 0;
        _queuedSkip = true;
        sendQueued();
    }

    // Ask on the next tick rather than at the usual interval.
    function pollNow() as Void {
        _lastPollMs = null;
    }

    // The phone has started a breather for this set. Its rest reaches us through
    // the usual poll as an ordinary rest on the same set; this lets it be labelled.
    function expectBreather() as Void {
        _expectBreatherUntil = System.getTimer() + EXPECT_BREATHER_MS;
        pollNow();
    }

    private function finish() as Void {
        restEndedMs = System.getTimer();
        state = doneLabel.length() > 0 ? DONE : READY;
        _finishedId = _timerId;
    }

    private function sendQueued() as Void {
        var id = _timerId;
        if (_acting || id == null || (!_queuedSkip && _queuedDelta == 0)) { return; }
        var path;
        var body = null;
        if (_queuedSkip) {
            path = "/api/resttimer/skip/" + id;
            _queuedSkip = false;
        } else {
            path = "/api/resttimer/adjust/" + id;
            body = {"deltaSeconds" => _queuedDelta};
            _queuedDelta = 0;
        }
        _acting = true;
        _actingId = id;
        var headers = {"Authorization" => "Bearer " + GeneratedAuthToken.VALUE};
        if (body != null) {
            headers["Content-Type"] = Communications.REQUEST_CONTENT_TYPE_JSON;
        }
        Communications.makeWebRequest(GeneratedAuthToken.BASE_URL + path, body, {
            :method => Communications.HTTP_REQUEST_METHOD_POST,
            :headers => headers,
            :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON,
        }, method(:onAction));
    }

    function onAction(code as Number, data as Dictionary or String or Null) as Void {
        _acting = false;
        // Skip answers 200 with no body, which the JSON parser reports as a bad
        // response rather than as success.
        var skipped = data == null && (code == 200 || code == Communications.INVALID_HTTP_BODY_IN_NETWORK_RESPONSE);
        if (code == 200 && data instanceof Dictionary) {
            var id = data["timerId"];
            if (id instanceof String) {
                if (state == REST) {
                    _timerId = id;
                } else {
                    // Skipped, or ran out, while the adjust was on its way.
                    _timerId = id;
                    _finishedId = id;
                }
                if (state == REST || _queuedSkip) {
                    sendQueued();
                }
            }
        } else if (!skipped) {
            // Refused or never sent: forget the local change so the next poll
            // shows whatever the server really has.
            _queuedDelta = 0;
            _queuedSkip = false;
            _timerId = null;
            _finishedId = null;
            if (state == REST) { state = READY; }
            note(code);
        }
        _lastPollMs = null;
    }

    private function poll() as Void {
        if (GeneratedAuthToken.BASE_URL.length() == 0 || GeneratedAuthToken.VALUE.length() == 0) {
            error = NOT_SET_UP;
            return;
        }
        _polling = true;
        Communications.makeWebRequest(GeneratedAuthToken.BASE_URL + "/api/resttimer/current", null, {
            :method => Communications.HTTP_REQUEST_METHOD_GET,
            :headers => {"Authorization" => "Bearer " + GeneratedAuthToken.VALUE},
            :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON,
        }, method(:onPoll));
    }

    private function note(code as Number) as Void {
        if (code == 200 || code == 204 || code == 404) {
            error = NO_ERROR;
        } else if (code == 401 || code == 403) {
            error = AUTH;
        } else if (code < 0) {
            error = NO_PHONE;
        } else {
            error = SERVER;
        }
    }

    function onPoll(code as Number, data as Dictionary or String or Null) as Void {
        _polling = false;
        if (_acting) { return; }
        // An empty 204 also arrives as a bad body on some devices.
        if (data == null && code == Communications.INVALID_HTTP_BODY_IN_NETWORK_RESPONSE) {
            code = 204;
        }
        note(code);
        if (code == 200 && data instanceof Dictionary) {
            apply(data as Dictionary);
        } else if (code == 204 && state == REST && leftMs() > AMBIGUOUS_MS) {
            // Skipped or cancelled on the phone. No buzz: that was a person.
            finish();
        }
    }

    // The phone saved or discarded the workout: the set on screen is no longer
    // due. The done screen stays, as the watch's own recording is still to be
    // saved, and no buzz: that was a person.
    private function end() as Void {
        if (state == REST) { finish(); }
        _progressId = null;
        if (state == DONE) {
            doneLabel = "Finished";
        } else if (state == READY) {
            state = IDLE;
            slot += 1;
        }
    }

    private function apply(data as Dictionary) as Void {
        if (data["ended"] == true) {
            end();
            return;
        }
        var progressId = data["progressId"];
        if (progressId instanceof String) {
            // No rest pending, but the phone has said where the workout is.
            if (state == REST) {
                if (leftMs() <= AMBIGUOUS_MS) { return; }
                finish();
            }
            if (!progressId.equals(_progressId)) {
                _progressId = progressId;
                describe(data);
                state = doneLabel.length() > 0 ? DONE : READY;
            }
            return;
        }

        var id = data["timerId"];
        var endsAt = RestTime.parse(data["endsAtUtc"]);
        var serverNow = RestTime.parse(data["serverNowUtc"]);
        if (!(id instanceof String) || endsAt == null || serverNow == null) { return; }
        if (state != REST && id.equals(_finishedId)) { return; }
        if (state == REST && id.equals(_timerId)) { return; }
        var left = endsAt.subtract(serverNow).value();
        // subtract() gives the size of the gap, so check which side we are on.
        if (endsAt.lessThan(serverNow)) { left = 0; }
        _timerId = id;
        _endMs = System.getTimer() + left * 1000;
        describe(data);
        var until = _expectBreatherUntil;
        breatherRest = until != null && System.getTimer() < until;
        _expectBreatherUntil = null;
        state = REST;
    }

    private function describe(data as Dictionary) as Void {
        slot += 1;
        phoneExercise = GymText.str(data["exerciseName"]);
        setNumber = GymText.num(data["nextSetNumber"]);
        totalSets = GymText.num(data["totalSets"]);
        exercise = GymText.shortName(phoneExercise);
        var entered = GymText.str(data["enteredReps"]);
        reps = entered.length() > 0 ? entered : GymText.str(data["targetReps"]);
        weight = GymText.str(data["targetWeight"]);
        doneLabel = GymText.str(data["doneLabel"]);
        breather = data["breather"] == true;
        position = GymText.position(setNumber, totalSets, GymText.num(data["warmupSets"]));
    }
}

module RestTime {
    // The server's ISO-8601 instant, always UTC. Monkey C has no parser and no
    // split(), and only the fixed-width first 19 characters matter.
    function parse(value as Object?) as Time.Moment? {
        if (!(value instanceof String) || value.length() < 19) { return null; }
        var year = field(value, 0, 4);
        var month = field(value, 5, 7);
        var day = field(value, 8, 10);
        var hour = field(value, 11, 13);
        var minute = field(value, 14, 16);
        var second = field(value, 17, 19);
        if (year == null || month == null || day == null
                || hour == null || minute == null || second == null) {
            return null;
        }
        return Time.Gregorian.moment({
            :year => year, :month => month, :day => day,
            :hour => hour, :minute => minute, :second => second,
        });
    }

    function field(value as String, from as Number, to as Number) as Number? {
        var part = value.substring(from, to);
        return part != null ? part.toNumber() : null;
    }
}

module GymText {
    const MAX_NAME_CHARS = 20;

    function str(value as Object?) as String { return value instanceof String ? value : ""; }
    function num(value as Object?) as Number { return value instanceof Number ? value : 0; }

    // "Warmup 1/2" or "Set 2/4"; the counts include warmups, which come first.
    function position(next as Number, total as Number, warmups as Number) as String {
        if (next <= 0 || total <= 0 || next > total) { return ""; }
        if (next <= warmups) {
            return "Warmup " + next.format("%d") + "/" + warmups.format("%d");
        }
        return "Set " + (next - warmups).format("%d") + "/" + (total - warmups).format("%d");
    }

    // Drops a trailing "(Incline, Neutral Grip)", then cuts at a word.
    function shortName(full as String) as String {
        var name = full;
        var chars = name.toCharArray();
        if (chars.size() > 0 && chars[chars.size() - 1] == ')') {
            for (var i = chars.size() - 1; i > 1; i--) {
                if (chars[i] == '(') {
                    name = name.substring(0, i - 1) as String;
                    break;
                }
            }
        }
        chars = name.toCharArray();
        if (chars.size() <= MAX_NAME_CHARS) { return name; }
        var cut = MAX_NAME_CHARS;
        for (var j = MAX_NAME_CHARS; j > 0; j--) {
            if (chars[j] == ' ') {
                cut = j;
                break;
            }
        }
        return name.substring(0, cut) as String;
    }

    // The big number fonts only have digits and a little punctuation, so
    // "8/side" or "AMRAP" has to be drawn in a text font.
    function isNumeric(value as String) as Boolean {
        var chars = value.toCharArray();
        for (var i = 0; i < chars.size(); i++) {
            var c = chars[i];
            if (!((c >= '0' && c <= '9') || c == '.' || c == '-')) { return false; }
        }
        return chars.size() > 0;
    }
}
