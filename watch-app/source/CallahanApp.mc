import Toybox.Application;
import Toybox.Lang;
import Toybox.Position;
import Toybox.Sensor;
import Toybox.System;
import Toybox.WatchUi;

class CallahanApp extends Application.AppBase {
    private var _engine as BlockEngine = new BlockEngine();
    private var _gym as GymEngine = new GymEngine();
    private var _gps as GpsStatus = new GpsStatus();
    private var _plans as FieldPlanStore = new FieldPlanStore();

    function initialize() {
        AppBase.initialize();
    }

    function onStart(state as Dictionary?) as Void {
        Sensor.setEnabledSensors([Sensor.SENSOR_HEARTRATE]);
        // GPS on from launch so it has a fix by the time START is pressed.
        // Connect IQ defaults to single-band GPS unless told otherwise, which
        // tracks noisier than the native Ultimate profile (2026-12-06 session),
        // so ask for the best solution the watch supports.
        try {
            Position.enableLocationEvents(Gps.options(), _gps.method(:onPosition));
        } catch (e) {
            // An unsupported combination throws; fall back to the plain request.
            Position.enableLocationEvents(Position.LOCATION_CONTINUOUS, _gps.method(:onPosition));
            Gps.mode = "default GPS";
        }
        _plans.fetch();
    }

    function onStop(state as Dictionary?) as Void {
        // Leaving the app any way at all must not lose a recording.
        if (_engine.isRecording()) { _engine.save(); }
        if (_gym.isRecording()) { _gym.save(); }
        Position.enableLocationEvents(Position.LOCATION_DISABLE, null);
    }

    function getInitialView() as [WatchUi.Views] or [WatchUi.Views, WatchUi.InputDelegates] {
        var view = new PickView(_gps, _plans);
        return [view, new PickDelegate(_engine, _gym, _gps, _plans, view)];
    }
}

module Gps {
    // What was asked for, shown before recording starts.
    var mode as String = "default GPS";

    // Best supported positioning configuration, most accurate first: multi-band,
    // SatIQ, multi-constellation L1, GPS only. Support differs per device, so
    // every step is checked at run time.
    function options() as Dictionary {
        var options = { :acquisitionType => Position.LOCATION_CONTINUOUS };
        if (!(Position has :hasConfigurationSupport)) { return options; }
        if ((Position has :CONFIGURATION_GPS_GLONASS_GALILEO_BEIDOU_L1_L5)
                && Position.hasConfigurationSupport(Position.CONFIGURATION_GPS_GLONASS_GALILEO_BEIDOU_L1_L5)) {
            options[:configuration] = Position.CONFIGURATION_GPS_GLONASS_GALILEO_BEIDOU_L1_L5;
            mode = "multi-band L1+L5";
        } else if ((Position has :CONFIGURATION_SAT_IQ)
                && Position.hasConfigurationSupport(Position.CONFIGURATION_SAT_IQ)) {
            options[:configuration] = Position.CONFIGURATION_SAT_IQ;
            mode = "SatIQ";
        } else if ((Position has :CONFIGURATION_GPS_GLONASS_GALILEO_BEIDOU_L1)
                && Position.hasConfigurationSupport(Position.CONFIGURATION_GPS_GLONASS_GALILEO_BEIDOU_L1)) {
            options[:configuration] = Position.CONFIGURATION_GPS_GLONASS_GALILEO_BEIDOU_L1;
            mode = "all systems L1";
        } else if ((Position has :CONFIGURATION_GPS)
                && Position.hasConfigurationSupport(Position.CONFIGURATION_GPS)) {
            options[:configuration] = Position.CONFIGURATION_GPS;
            mode = "GPS only";
        }
        System.println("GPS configuration: " + options[:configuration]);
        return options;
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
    // "14:05"
    function timeOfDay() as String {
        var t = System.getClockTime();
        return t.hour.format("%d") + ":" + t.min.format("%02d");
    }

    function km(m as Float) as String {
        return (m / 1000.0).format("%.2f");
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
