namespace Callahan.Api.Models;

// Opt-in point-by-point analysis of one gameplay block. Keyed by the block's
// start rather than WatchBlock.Id, because a re-sync replaces the blocks.
public class GameplayAnalysis
{
    public int Id { get; set; }
    public int ActivityId { get; set; }
    public Activity? Activity { get; set; }
    public int BlockStartSeconds { get; set; }
    public bool Enabled { get; set; }
    // Set for every block of the activity at once: the screen hides warnings
    // per session.
    public bool WarningsHidden { get; set; }
    // Hand corrections to the lap presses, as seconds from the activity's
    // start: {"add":[7025],"remove":[7071]}. Null = the laps as recorded.
    public string? PressEditsJson { get; set; }
}
