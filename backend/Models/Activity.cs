namespace Callahan.Api.Models;

public class Activity
{
    public int Id { get; set; }
    public DateOnly Date { get; set; }
    public ActivityType Type { get; set; }
    public ActivitySource Source { get; set; }
    public int DurationSeconds { get; set; }
    public decimal? DistanceKm { get; set; }
    public int? Calories { get; set; }
    public int? AvgHeartRate { get; set; }
    public string? Notes { get; set; }
    public string? GarminActivityId { get; set; }
    // Wall-clock start as Garmin records it (startTimeLocal in RawJson), so
    // same-day activities sort in the order they happened. Null on manual
    // entries; set by GarminActivityMetrics.Apply on every sync.
    public DateTime? StartTimeLocal { get; set; }

    // The primary session-type label. Extras live in SessionTags; this one
    // additionally drives activityLabel, the suggestion heuristic and the
    // "Game" lap-classification gate. Invariant (enforced in the controller,
    // not the DB): whenever this is non-null it also has a matching row in
    // SessionTags.
    public int? ActivitySessionTypeId { get; set; }
    public ActivitySessionType? ActivitySessionType { get; set; }

    // Every session-type label on this activity, primary included. One Garmin
    // recording that was a field session plus a throwing block is tagged with
    // both here so the calendar and the monthly breakdown show each.
    public List<ActivitySessionTag> SessionTags { get; set; } = new();

    // Which tournament this game belongs to, if any. Ultimate-only in
    // practice (set by the date-range attach sweep or the manual picker) but
    // not type-constrained at the DB level - a stray non-Ultimate row here is
    // harmless, not worth a check constraint for.
    public int? TournamentId { get; set; }

    // Garmin rename state (see GarminActivityNamer). Pending is the name waiting
    // to be pushed by the sync container; Set is the last name Callahan pushed,
    // so a later re-tag can rename again while a hand-typed Garmin name is never
    // overwritten.
    public string? GarminNamePending { get; set; }
    public string? GarminNameSet { get; set; }
    // The pending name was typed by hand in Callahan: pushed without the
    // live-name check, and once pushed it counts as a hand name (GarminNameSet
    // stays null), so a later re-tag never overwrites it.
    public bool GarminNameManual { get; set; }
    // Who a game was against, entered in Callahan. With the tournament it
    // makes the game's Garmin name ("Melb Tourney 26 vs Mudlarks").
    public string? Opponent { get; set; }
    // The session types were chosen (or cleared) in Callahan, so a watch
    // upload arriving afterwards leaves them alone.
    public bool SessionTypesSetByHand { get; set; }
    public Tournament? Tournament { get; set; }

    // Cached sum of ActivityLap.DistanceM where IntensityType == "ACTIVE",
    // recomputed whenever laps are (re)synced - so reading it never needs to
    // touch the Laps table.
    public decimal? HighSpeedDistanceM { get; set; }

    // Rough cone spacing the athlete paces out before a High Speed
    // Intervals session - GPS/lap data can't give this directly (shuttle
    // turns make GPS distance an underestimate), so it's entered manually.
    public int? ConeDistanceM { get; set; }

    // Lap-derived on/off-field split for Ultimate "Game" activities, computed
    // by LapFieldClassifier at lap-sync time and on session-type change, and
    // recomputable in bulk via POST /api/activities/laps/reclassify with no
    // Garmin traffic. All null on runs and on non-Game Ultimate sessions.
    public int? OnFieldSeconds { get; set; }
    public int? OffFieldSeconds { get; set; }
    public int? MixedSeconds { get; set; }
    public int? PointsPlayed { get; set; }
    public decimal? OnFieldDistanceM { get; set; }
    // On-field seconds spent inside a detected point ("live play"), as opposed
    // to OnFieldSeconds which also counts waiting on the line between points.
    // Always <= OnFieldSeconds. See GeometryResult.LivePlaySeconds.
    public int? LivePlaySeconds { get; set; }
    // GPS distance (metres) covered inside detected points - the live-play
    // counterpart to OnFieldDistanceM. Always <= OnFieldDistanceM.
    public decimal? LivePlayDistanceM { get; set; }
    // Off-field gaps of at least 60 s between on-field stints - the rests that
    // go with PointsPlayed (back-to-back points or rests make either count
    // ambiguous alone). Null when there's no geometry (NoTrack) or Garmin's
    // own labels were used (LabelledFromGarmin). See GeometryResult.RestPeriods.
    public int? RestPeriods { get; set; }
    // Count of adjacent lap pairs that shared an on/off state - i.e. missed
    // lap presses. 0 means a clean capture. Doubles as feedback on lapping.
    public int? AlternationViolations { get; set; }
    // Audit trail: which classifier path ran (LapClassifierMethod.*) and at what
    // algorithm version - so a wrong call is diagnosable later without
    // re-running anything.
    public string? LapClassifierMethod { get; set; }
    public int? LapClassifierVersion { get; set; }
    // The athlete's answer to "was a warmup recorded?" for an Ultimate game: true
    // = yes, false = no (he went straight in), null = don't know. When known it
    // fixes FieldGeometry's gameplay start instead of inferring it from
    // line-ups (see LapFieldClassifier.KnownGameplayStart). Never inferred from
    // lap position - he sometimes starts recording on the sideline.
    public bool? WarmupRecorded { get; set; }

    // The full Garmin activity summary as received, stored verbatim and never
    // queried - a hedge so a field not modelled above (training effect,
    // activity training load, max HR, elevation gain, ...) is still
    // recoverable from already-synced rows without re-hitting Garmin. Mirrors
    // DailyWellness.RawJson. Kept out of ActivityDto deliberately: GET
    // /api/activities returns whole date ranges and nothing reads this.
    public string? RawJson { get; set; }

    // Garmin's own per-activity training metrics (Firstbeat / EPOC), parsed
    // out of RawJson by GarminActivityMetrics whenever it is (re)stored: the
    // training-load figure, the aerobic / anaerobic training-effect scores
    // (0-5), and Garmin's label for the dominant effect (SPEED,
    // ANAEROBIC_CAPACITY, AEROBIC_BASE, RECOVERY, ...). All null when the
    // watch didn't score the session (short sessions, no HR) and on
    // manually-entered activities. Load is rounded to whole and the effects
    // to 1dp on ingest; the unrounded originals stay in RawJson.
    public decimal? ActivityTrainingLoad { get; set; }
    public decimal? AerobicTrainingEffect { get; set; }
    public decimal? AnaerobicTrainingEffect { get; set; }
    public string? TrainingEffectLabel { get; set; }

    public List<ActivityLap> Laps { get; set; } = new();

    // The per-second GPS stream, when one has been synced (Ultimate only).
    // Inert unless explicitly Include'd - it carries a ~100 KB blob.
    public ActivityTrack? Track { get; set; }

    // Manual entry: the game's final score from the athlete's own record, since
    // Garmin has no concept of a team score. Gives "points played" a real
    // denominator. Both null until entered; entered as a pair.
    public int? FinalScoreFor { get; set; }
    public int? FinalScoreAgainst { get; set; }

    // The athlete's own post-game reflections. Separate from Notes, which the
    // Garmin sync overwrites with the activity title on every re-sync; this
    // one is only ever written by PUT /reflection.
    public string? Reflection { get; set; }

    public DateTime? DeletedAt { get; set; }
}
