import Toybox.Activity;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.UserProfile;

// The heart rate gauge round the edge, like the native one: five zone
// colours over the left-hand arc and a marker at the current rate. Zones
// are the watch's own (UserProfile), so they match the native gauge.
module HeartGauge {
    const COLOURS = [
        Graphics.COLOR_LT_GRAY, Graphics.COLOR_BLUE, Graphics.COLOR_GREEN,
        Graphics.COLOR_ORANGE, Graphics.COLOR_RED,
    ];
    // Degrees, Garmin's convention (0 = 3 o'clock, anticlockwise): the
    // gauge runs clockwise from 7 o'clock up to 11 o'clock.
    const FROM = 220;
    const TO = 140;
    const WIDTH = 10;

    // The current rate, or null while the sensor has none.
    function rate() as Number? {
        var info = Activity.getActivityInfo();
        return (info != null && info.currentHeartRate != null) ? info.currentHeartRate as Number : null;
    }

    function draw(dc as Graphics.Dc, hr as Number?) as Void {
        var zones = UserProfile.getHeartRateZones(UserProfile.HR_ZONE_SPORT_GENERIC);
        if (zones == null || zones.size() < 6) { return; }
        var cx = dc.getWidth() / 2;
        var cy = dc.getHeight() / 2;
        var r = cx - WIDTH / 2 - 2;
        var lo = zones[0] as Number;
        var hi = zones[5] as Number;
        var span = (FROM - TO).toFloat();
        dc.setPenWidth(WIDTH);
        for (var z = 0; z < 5; z++) {
            var a = FROM - (((zones[z] as Number) - lo) * span / (hi - lo));
            var b = FROM - (((zones[z + 1] as Number) - lo) * span / (hi - lo));
            dc.setColor(COLOURS[z] as Number, Graphics.COLOR_TRANSPARENT);
            dc.drawArc(cx, cy, r, Graphics.ARC_CLOCKWISE, a.toNumber(), b.toNumber() + 1);
        }
        if (hr != null) {
            var clamped = hr < lo ? lo : (hr > hi ? hi : hr);
            var deg = FROM - ((clamped - lo) * span / (hi - lo));
            dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
            dc.setPenWidth(WIDTH + 8);
            dc.drawArc(cx, cy, r - 2, Graphics.ARC_CLOCKWISE, deg.toNumber() + 2, deg.toNumber() - 2);
        }
        dc.setPenWidth(1);
    }
}
