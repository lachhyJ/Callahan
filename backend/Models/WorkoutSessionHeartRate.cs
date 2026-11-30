namespace Callahan.Api.Models;

// The wrist heart-rate stream for one gym session, 1:1 with WorkoutSession.
// Pulled from the matched Garmin strength activity by garmin_sync.py. Own
// entity, never columns on WorkoutSession, so a ~30 KB blob is only loaded by
// the one endpoint that wants it (same reasoning as ActivityTrack).
//
// Only seconds that carry a reading are stored. Garmin's strength stream is
// irregular, one sample every ~2 s (1-17 s apart in the two sessions checked
// 2026-12-01), so T is not a regular grid and a gap in it is a real one.
public class WorkoutSessionHeartRate
{
    public int Id { get; set; }
    public int WorkoutSessionId { get; set; }
    public WorkoutSession WorkoutSession { get; set; } = null!;

    // Absolute epoch ms of the first stored sample. Set ticks carry absolute
    // UTC times too, so the page subtracts - no shared-origin convention.
    public long StartEpochMs { get; set; }

    // Denormalised so a sync response can say "already has HR" without
    // loading SamplesJson.
    public int SampleCount { get; set; }

    // {"t":[int seconds from StartEpochMs],"hr":[int bpm]}
    public string SamplesJson { get; set; } = "";
}
