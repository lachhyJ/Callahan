import Toybox.ActivityRecording;
import Toybox.FitContributor;
import Toybox.Lang;

// Writes the watch app data into the recording: five developer fields on
// every lap. Lap fields, because a session-level string field never reached
// the original file (probe, 2026-12-03). The values in place when a lap
// closes are written to that lap, so set() is called for the *next* lap
// only after addLap().
class WatchAppData {
    // Field ids match resources/fit/fit.xml; names match the sync's reader.
    private const TYPE_ID = 0;
    private const BLOCK_ID = 1;
    private const KIND_ID = 2;
    private const JOIN_ID = 3;
    private const PHASE_ID = 4;
    private const BLOCK_LEN = 24;
    private const KIND_LEN = 12;

    private var _type as FitContributor.Field;
    private var _block as FitContributor.Field;
    private var _kind as FitContributor.Field;
    private var _join as FitContributor.Field;
    private var _phase as FitContributor.Field;

    function initialize(session as ActivityRecording.Session) {
        _type = session.createField("callahan_type", TYPE_ID, FitContributor.DATA_TYPE_UINT8,
            {:mesgType => FitContributor.MESG_TYPE_LAP});
        _block = session.createField("callahan_block", BLOCK_ID, FitContributor.DATA_TYPE_STRING,
            {:mesgType => FitContributor.MESG_TYPE_LAP, :count => BLOCK_LEN});
        _kind = session.createField("callahan_kind", KIND_ID, FitContributor.DATA_TYPE_STRING,
            {:mesgType => FitContributor.MESG_TYPE_LAP, :count => KIND_LEN});
        // 1 on a lap that continues the one before it (the lap button was
        // pressed by mistake and undone); the sync merges the two.
        _join = session.createField("callahan_join", JOIN_ID, FitContributor.DATA_TYPE_UINT8,
            {:mesgType => FitContributor.MESG_TYPE_LAP});
        // Gameplay laps alternate: 1 = point, 2 = rest, 0 = not a gameplay lap.
        _phase = session.createField("callahan_phase", PHASE_ID, FitContributor.DATA_TYPE_UINT8,
            {:mesgType => FitContributor.MESG_TYPE_LAP});
    }

    function set(typeId as Number, block as String, kind as String, joined as Boolean, phase as Number) as Void {
        _type.setData(typeId);
        _block.setData(block);
        _kind.setData(kind);
        _join.setData(joined ? 1 : 0);
        _phase.setData(phase);
    }
}
