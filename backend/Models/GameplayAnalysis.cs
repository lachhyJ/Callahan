namespace Callahan.Api.Models;

// Point-by-point analysis of one gameplay block, on or off per block (games
// start on). Keyed by the block's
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
    // What the player did with each suggested press, kept as labelled data for
    // judging the suggester: a JSON array of {key, type, sec, from, why,
    // verdict, at}, verdict "accepted" or "dismissed". Dismissed ones stay
    // hidden on later visits. Null = none yet.
    public string? SuggestionVerdictsJson { get; set; }
}
