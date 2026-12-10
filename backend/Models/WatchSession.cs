namespace Callahan.Api.Models;

// The watch app data on an activity recorded with the Callahan watch app:
// the session type picked on the watch and the named blocks. The app writes
// it into the recording itself (FIT developer fields on every lap), and the
// Garmin sync reads it from the original file, since Garmin's API doesn't
// surface those fields and drops the app's activity name.
public class WatchSession
{
    public int Id { get; set; }
    public int ActivityId { get; set; }
    public Activity? Activity { get; set; }
    public int ActivitySessionTypeId { get; set; }
    public ActivitySessionType? SessionType { get; set; }
    public DateTime CreatedAt { get; set; }
    public List<WatchBlock> Blocks { get; set; } = new();
}

// One named stretch of a watch session (Drill, Throwing, Gameplay, Misc):
// consecutive laps the watch marked with the same block. Times are seconds
// from the activity's start, so they line up with the synced laps.
public class WatchBlock
{
    public int Id { get; set; }
    public int WatchSessionId { get; set; }
    public WatchSession? WatchSession { get; set; }
    public int Index { get; set; }
    public string Name { get; set; } = "";
    public string Kind { get; set; } = "";
    public int StartSeconds { get; set; }
    public int EndSeconds { get; set; }
    // Starts of the half-time laps inside the block, same clock as above.
    public List<int> HalfTimeStarts { get; set; } = new();
}
