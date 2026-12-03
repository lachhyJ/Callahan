import Toybox.ActivityRecording;
import Toybox.FitContributor;
import Toybox.Lang;

// Writes the watch app data into the recording: three developer fields on
// every lap. Lap fields, because a session-level string field never reached
// the original file (probe, 2026-12-03). The values in place when a lap
// closes are written to that lap, so set() is called for the *next* lap
// only after addLap().
class WatchAppData {
    // Field ids match resources/fit/fit.xml; names match the sync's reader.
    private const TYPE_ID = 0;
    private const BLOCK_ID = 1;
    private const KIND_ID = 2;
    private const BLOCK_LEN = 24;
    private const KIND_LEN = 12;

    private var _type as FitContributor.Field;
    private var _block as FitContributor.Field;
    private var _kind as FitContributor.Field;

    function initialize(session as ActivityRecording.Session) {
        _type = session.createField("callahan_type", TYPE_ID, FitContributor.DATA_TYPE_UINT8,
            {:mesgType => FitContributor.MESG_TYPE_LAP});
        _block = session.createField("callahan_block", BLOCK_ID, FitContributor.DATA_TYPE_STRING,
            {:mesgType => FitContributor.MESG_TYPE_LAP, :count => BLOCK_LEN});
        _kind = session.createField("callahan_kind", KIND_ID, FitContributor.DATA_TYPE_STRING,
            {:mesgType => FitContributor.MESG_TYPE_LAP, :count => KIND_LEN});
    }

    function set(typeId as Number, block as String, kind as String) as Void {
        _type.setData(typeId);
        _block.setData(block);
        _kind.setData(kind);
    }
}
