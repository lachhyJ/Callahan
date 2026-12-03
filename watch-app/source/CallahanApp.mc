import Toybox.Application;
import Toybox.Lang;
import Toybox.Position;
import Toybox.Sensor;
import Toybox.WatchUi;

class CallahanApp extends Application.AppBase {
    private var _engine as BlockEngine = new BlockEngine();
    private var _gps as GpsStatus = new GpsStatus();

    function initialize() {
        AppBase.initialize();
    }

    function onStart(state as Dictionary?) as Void {
        Sensor.setEnabledSensors([Sensor.SENSOR_HEARTRATE]);
        // GPS on from launch so it has a fix by the time START is pressed.
        Position.enableLocationEvents(Position.LOCATION_CONTINUOUS, _gps.method(:onPosition));
    }

    function onStop(state as Dictionary?) as Void {
        // Leaving the app any way at all must not lose a recording.
        if (_engine.isRecording()) { _engine.save(); }
        Position.enableLocationEvents(Position.LOCATION_DISABLE, null);
    }

    function getInitialView() as [WatchUi.Views] or [WatchUi.Views, WatchUi.InputDelegates] {
        var view = new PickView(_engine, _gps);
        return [view, new PickDelegate(_engine, _gps, view)];
    }
}

class GpsStatus {
    var quality as Position.Quality = Position.QUALITY_NOT_AVAILABLE;

    function initialize() {}

    function onPosition(info as Position.Info) as Void {
        quality = info.accuracy;
    }

    function label() as String {
        return (["No GPS", "GPS last known", "GPS poor", "GPS usable", "GPS good"] as Array<String>)[quality as Number];
    }
}

module Fmt {
    function km(m as Float) as String {
        return (m / 1000.0).format("%.2f") + " km";
    }

    function clock(ms as Number) as String {
        var s = ms / 1000;
        var h = s / 3600;
        var m = (s / 60) % 60;
        return h > 0
            ? h.format("%d") + ":" + m.format("%02d") + ":" + (s % 60).format("%02d")
            : m.format("%d") + ":" + (s % 60).format("%02d");
    }
}
