import Toybox.Application;
import Toybox.Communications;
import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

// The Field 1 / Field 2 step tables: fetched from Callahan through the phone
// (Garmin Connect) when the app opens, and kept on the watch so a field with no
// signal, or a lapsed token, still has the last copy. The step format is in
// docs/program-sync.md.
class FieldPlanStore {
    private const KEY = "fieldPlans";
    private var _status as String = "saved plan";

    function initialize() {}

    function fetch() as Void {
        if (GeneratedAuthToken.BASE_URL.length() == 0) { _status = "no server set"; return; }
        if (!System.getDeviceSettings().phoneConnected) { _status = "no phone"; return; }
        _status = "fetching";
        Communications.makeWebRequest(
            GeneratedAuthToken.BASE_URL + "/api/program/field-plans",
            null,
            {
                :method => Communications.HTTP_REQUEST_METHOD_GET,
                :headers => {
                    "Authorization" => "Bearer " + GeneratedAuthToken.VALUE,
                    "X-Callahan-Watch-Build" => GeneratedAuthToken.BUILD,
                },
                :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON,
            },
            method(:onResponse));
    }

    function onResponse(code as Number, data as Null or Dictionary or String) as Void {
        if (code == 200 && data instanceof Dictionary && data["plans"] instanceof Array
                && (data["plans"] as Array).size() > 0) {
            Application.Storage.setValue(KEY, data["plans"] as Array<Application.PropertyValueType>);
            _status = "plan updated";
        } else if (code == 401 || code == 403) {
            _status = "token expired";
        } else {
            _status = "fetch failed " + code.format("%d");
        }
        WatchUi.requestUpdate();
    }

    // The plan for "field-1" / "field-2", or null when none has been fetched.
    function plan(key as String) as Dictionary? {
        var plans = Application.Storage.getValue(KEY);
        if (!(plans instanceof Array)) { return null; }
        for (var i = 0; i < plans.size(); i++) {
            var p = plans[i] as Dictionary;
            if (key.equals(p["key"])) { return p; }
        }
        return null;
    }

    function status(key as String) as String {
        var p = plan(key);
        if (p == null) { return "No plan: " + _status; }
        return p["outOfDate"] == true ? "Plan OUT OF DATE" : _status;
    }
}
