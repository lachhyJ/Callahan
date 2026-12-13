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
    // Free text from the Detail tab: what the player thinks happened.
    public string? Notes { get; set; }
    // Flags the player has looked at, as a JSON array of keys like "rest:1285".
    // A checked flag stops counting on the Detail tab's badge. Null = none.
    public string? CheckedFlagsJson { get; set; }
    // Hand corrections to the lap presses, as seconds from the activity's
    // start: {"add":[7025],"remove":[7071]}. Null = the laps as recorded.
    public string? PressEditsJson { get; set; }
}
