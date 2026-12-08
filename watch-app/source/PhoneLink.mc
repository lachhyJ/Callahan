import Toybox.Communications;
import Toybox.Lang;
import Toybox.System;

// The Bluetooth line to the Callahan iPhone app. Transport only: GymTick decides
// what to send and what silence means.
class PhoneLink {
    private var _onMessage as (Method(data as Dictionary) as Void)? = null;
    private var _onSendFailed as (Method() as Void)? = null;

    function listen(onMessage as Method(data as Dictionary) as Void,
            onSendFailed as Method() as Void) as Void {
        _onMessage = onMessage;
        _onSendFailed = onSendFailed;
        Communications.registerForPhoneAppMessages(method(:onPhone));
    }

    // Bluetooth is up. It says nothing about whether Callahan can answer.
    function connected() as Boolean {
        return System.getDeviceSettings().phoneConnected;
    }

    // `urgent`: report back if the watch could not hand the message over.
    function send(message as Dictionary, urgent as Boolean) as Void {
        Communications.transmit(message, null, new SendListener(urgent ? _onSendFailed : null));
    }

    function onPhone(msg as Communications.PhoneAppMessage) as Void {
        var data = msg.data;
        var handler = _onMessage;
        if (data instanceof Dictionary && handler != null) { handler.invoke(data); }
    }
}

class SendListener extends Communications.ConnectionListener {
    private var _onFailed as (Method() as Void)?;

    function initialize(onFailed as (Method() as Void)?) {
        ConnectionListener.initialize();
        _onFailed = onFailed;
    }

    function onComplete() as Void {}

    function onError() as Void {
        var handler = _onFailed;
        if (handler != null) { handler.invoke(); }
    }
}
