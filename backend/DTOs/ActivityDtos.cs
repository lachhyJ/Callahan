using System.Collections.Generic;

namespace Callahan.Api.DTOs;

public record ActivityDto(
    int Id,
    DateOnly Date,
    string Type,
    string Source,
    int DurationSeconds,
    decimal? DistanceKm,
    int? Calories,
    int? AvgHeartRate,
    string? Notes,
    int? ActivitySessionTypeId,
    string? ActivitySessionTypeName,
    int LapCount,
    int ActiveLapCount,
    decimal? HighSpeedDistanceKm,
    int? ConeDistanceM,
    // Lap-derived on/off-field split - all null unless this is an Ultimate
    // "Game" activity with synced laps. RawJson is deliberately not exposed
    // here. Defaulted so Running-only call sites don't have to pass them.
    int? OnFieldSeconds = null,
    int? OffFieldSeconds = null,
    int? MixedSeconds = null,
    int? PointsPlayed = null,
    decimal? OnFieldDistanceKm = null,
    // On-field time inside a detected point ("live play"), <= OnFieldSeconds.
    int? LivePlaySeconds = null,
    // Distance (km) covered inside detected points, <= OnFieldDistanceKm.
    decimal? LivePlayDistanceKm = null,
    // Off-field rests of >= 60 s between on-field stints; pairs with PointsPlayed.
    int? RestPeriods = null,
    int? AlternationViolations = null,
    string? LapClassifierMethod = null,
    int? LapClassifierVersion = null,
    // Number of GPS samples in the activity's synced track (0 = no track). The
    // sync uses this to fetch the stream only once per activity.
    int TrackSampleCount = 0,
    // Which tournament this game belongs to, if any - set by the date-range
    // attach sweep or the manual picker on the game detail page.
    int? TournamentId = null,
    string? TournamentName = null,
    // Manually-entered final score (null until entered, always as a pair).
    int? FinalScoreFor = null,
    int? FinalScoreAgainst = null,
    // Every session-type label on this activity, primary first then by
    // SortOrder. Contains just the primary for call sites that don't load the
    // tag set; null only on the pre-classification default. ActivitySessionTypeId
    // / ...Name above stay as the primary's id/name for existing consumers.
    IReadOnlyList<ActivitySessionTypeDto>? SessionTypes = null,
    // "Was a warmup recorded?" for an Ultimate game: true / false / null
    // (don't know). See Activity.WarmupRecorded.
    bool? WarmupRecorded = null,
    // Garmin's wall-clock start, for ordering same-day activities. Null on
    // manual entries. See Activity.StartTimeLocal.
    DateTime? StartTimeLocal = null,
    // Free-text post-game reflections. Single-activity reads only; list reads
    // leave it null so a long note never rides along on every list row.
    string? Reflection = null,
    // A Garmin rename still waiting to be pushed (see GarminNamesController).
    string? GarminNamePending = null,
    // Whether watch app data is stored for this activity. Only the sync's POST
    // answers this (null elsewhere): it re-reads a recent recording while false.
    bool? HasWatchData = null,
    // Who a game was against (see Activity.Opponent).
    string? Opponent = null);

// PUT /api/activities/{id}/opponent body. Blank clears it.
public record UpdateActivityOpponentRequest(string? Opponent);

// PUT /api/activities/{id}/reflection body. Blank or null clears it.
public record UpdateActivityReflectionRequest(string? Reflection);

// PUT /api/activities/{id}/warmup body. null = don't know.
public record UpdateWarmupRecordedRequest(bool? WarmupRecorded);

// PUT /api/activities/{id}/score body. Both values or neither.
public record UpdateActivityScoreRequest(int? FinalScoreFor, int? FinalScoreAgainst);

public record CreateActivityRequest(
    DateOnly Date,
    string Type,
    int DurationSeconds,
    decimal? DistanceKm,
    int? Calories,
    int? AvgHeartRate,
    string? Notes,
    string Source = "Manual",
    string? GarminActivityId = null,
    // Full Garmin activity summary, stored verbatim on the activity as a hedge
    // against fields not modelled yet. Only the Garmin sync sends this.
    string? RawJson = null);

// PUT /api/activities/{id}/session-types body. PrimaryId names the primary
// label (null = clear the whole classification). TypeIds is the full desired
// set of extra labels; the controller unions PrimaryId in, so callers may send
// it in TypeIds or not. A non-empty TypeIds with a null PrimaryId is rejected -
// a classified activity always has a primary.
public record UpdateActivitySessionTagsRequest(int? PrimaryId, List<int>? TypeIds);

public record ActivitySessionTypeDto(int Id, string Name, string ActivityType, string Family);

public record ActivityLapDto(
    int LapIndex,
    string? IntensityType,
    decimal? DistanceM,
    decimal? DurationSeconds,
    decimal? MovingDurationSeconds,
    decimal? AvgSpeedMps,
    decimal? MaxSpeedMps,
    int? AvgHeartRate,
    int? MaxHeartRate,
    string? FieldState);

public record UpsertActivityLapRequest(
    int LapIndex,
    string? IntensityType,
    decimal? DistanceM,
    decimal? DurationSeconds,
    decimal? MovingDurationSeconds,
    decimal? AvgSpeedMps,
    decimal? MaxSpeedMps,
    int? AvgHeartRate,
    int? MaxHeartRate,
    // Garmin lapDTOs.startTimeGMT - absolute lap start, the join key against
    // the GPS track. Null from the pre-track sync.
    DateTime? StartTimeGmt = null);

public record UpsertActivityLapsRequest(List<UpsertActivityLapRequest> Laps);

public record ActivityLapsResponse(List<ActivityLapDto> Laps, decimal? HighSpeedDistanceKm);

// PUT /api/activities/{id}/track body. Samples are four parallel arrays; T is
// seconds from StartEpochMs. Same shape the sync builds and the test fixtures
// carry. Hr is the wrist heart rate per sample, null where a sample had no
// reading; the whole array is absent on tracks synced before it was kept
// (2026-12-03), so readers must treat it as optional.
public record TrackSamplesDto(
    List<double> T,
    List<double> Lat,
    List<double> Lon,
    List<double> Spd,
    List<int?>? Hr = null);

public record UpsertTrackRequest(
    long StartEpochMs,
    int SampleCount,
    decimal? MedianSpacingSec,
    TrackSamplesDto Samples);

public record ActivityTrackResponse(
    int SampleCount,
    int? OnFieldSeconds,
    int? OffFieldSeconds,
    int? PointsPlayed,
    string? LapClassifierMethod);

public record ReclassifyChange(
    int ActivityId,
    DateOnly Date,
    string? MethodBefore,
    string? MethodAfter,
    int? PointsPlayed,
    int? AlternationViolations);

public record ReclassifyResponse(
    int ClassifierVersion,
    int Reclassified,
    List<ReclassifyChange> Changes);

public record UpdateConeDistanceRequest(int? ConeDistanceM);

public record UpdateActivityTournamentRequest(int? TournamentId);

public record TournamentDto(int Id, string Name, DateOnly StartDate, DateOnly EndDate, int GameCount, int? SeasonId, int? TaperDays, string? TaperProfile = null);

// TaperProfile: "Regionals", "Nationals" or "None". Left out (an older client), a
// TaperDays above 0 keeps the tournament's existing profile, or Regionals.
public record CreateTournamentRequest(string Name, DateOnly StartDate, DateOnly EndDate, int? SeasonId, int? TaperDays, string? TaperProfile = null);

public record UpdateTournamentRequest(string Name, DateOnly StartDate, DateOnly EndDate, int? SeasonId, int? TaperDays, string? TaperProfile = null);

// Response from the date-range attach sweep - how many previously-unlinked
// Ultimate activities in [StartDate, EndDate] got linked to this tournament.
public record AttachGamesResponse(int Attached);

// GET /api/activities/{id}/field-timeline - the on/off segments FieldGeometry
// computes but ApplyLapDerivedAggregates discards after aggregating. Recomputed
// on every read from the stored raw track rather than persisted, so it always
// reflects the current FieldGeometryOptions tuning. StartSec/EndSec are
// relative to the track's start, not absolute epochs.
public record FieldSegmentDto(bool OnField, int StartSec, int EndSec);

// One lap press window, same time base as FieldSegmentDto. Kind is from the
// lap's own speeds (LapKind), FieldState is the classifier's stored label from
// the geometry - showing both is what makes a disagreement visible.
public record FieldTimelineLapDto(int LapIndex, int StartSec, int EndSec, string Kind, string? FieldState);

public record FieldTimelineDto(
    int TotalSeconds,
    List<FieldSegmentDto> Segments,
    // Empty when the game wasn't lap-pressed (see LapFieldClassifier.PressedLaps).
    List<FieldTimelineLapDto> Laps);

public record DeletedActivityDto(
    int Id,
    DateOnly Date,
    string Type,
    string Source,
    int DurationSeconds,
    decimal? DistanceKm,
    string? Notes,
    int? ActivitySessionTypeId,
    string? ActivitySessionTypeName,
    DateTime DeletedAt);

// One Club Training recording with the figures the club-session list and page
// show side by side. Distance is Garmin's whole-recording figure. The
// track-derived pair is null when no track has synced; max HR and zones are
// null when Garmin's summary didn't carry them.
public record ClubSessionDto(
    int Id,
    DateOnly Date,
    DateTime? StartTimeLocal,
    int DurationSeconds,
    string? Title,
    decimal? DistanceKm,
    int? Calories,
    int? AvgHeartRate,
    int? MaxHeartRate,
    decimal? TrainingLoad,
    decimal? AerobicTrainingEffect,
    decimal? AnaerobicTrainingEffect,
    string? TrainingEffectLabel,
    IReadOnlyList<int>? ZoneSeconds,
    decimal? HighSpeedDistanceM,
    int? SprintCount,
    string? GarminNamePending = null,
    int? MovingSeconds = null,
    int? ModerateIntensityMinutes = null,
    int? VigorousIntensityMinutes = null,
    int? SweatLossMl = null,
    int? BodyBatteryChange = null);

// GET /api/club-sessions/{id}/stream: speed and heart rate across the session
// for the chart, plus the lap windows to band behind them. T is seconds from
// the first sample; Hr is null when the track predates HR being kept, and an
// entry is null where that sample had no reading. Laps is empty unless the
// session has at least two timed laps (one lap is just the whole recording).
// Blocks is empty unless the session was recorded with the watch app.
public record ClubSessionStreamDto(
    IReadOnlyList<int> T,
    IReadOnlyList<double> Spd,
    IReadOnlyList<int?>? Hr,
    IReadOnlyList<ClubSessionLapDto> Laps,
    IReadOnlyList<ClubSessionBlockDto> Blocks);

public record ClubSessionLapDto(int Index, int StartSec, int EndSec);

// One watch-app block. StartSec/EndSec are on the stream's time axis;
// DurationSec is the block's own length. DistanceM and AvgHr are null when no
// lap or heart-rate reading falls inside it.
public record ClubSessionBlockDto(
    string Name, string Kind, int StartSec, int EndSec, int DurationSec,
    double? DistanceM, double HighSpeedM, int? AvgHr)
{
    // The block's start in seconds from the activity's start: its key for the
    // opt-in. Analysis is null unless opted in.
    public int BlockStartSeconds { get; init; }
    public GameplayAnalysisDto? Analysis { get; init; }
}

// StartSec is seconds from the activity's start. RestSec is the time since the
// previous point (or the block's first press, or the end of half time).
public record GameplayPointDto(int StartSec, int DurationSec, int RestSec, double DistanceM, double HighSpeedM, int? AvgHr)
{
    public bool SecondHalf { get; init; }
}

// Hard running during a rest: the point after it was probably pressed late or
// not at all.
public record GameplayFlagDto(int AtSec, double Mps);

// One stretch between two presses. Kind is "point", "rest", "short" (a point
// too short to count) or "half" (half time).
public record GameplayLapDto(int StartSec, int DurationSec, string Kind, double DistanceM, double HighSpeedM, int? AvgHr);

public record GameplayAnalysisDto(
    IReadOnlyList<GameplayPointDto> Points, IReadOnlyList<GameplayFlagDto> Flags, IReadOnlyList<GameplayLapDto> Laps)
{
    // Hand corrections made to the lap presses (see GameplayAnalysis.PressEditsJson).
    public int EditsAdded { get; init; }
    public int EditsRemoved { get; init; }
    // What the editor needs to redraw the laps itself: the presses as the
    // watch recorded them in this block, the corrections on top of them, where
    // the block ends, and the half-time presses. All seconds from the start.
    public IReadOnlyList<int> RecordedPresses { get; init; } = [];
    public IReadOnlyList<int> AddedPresses { get; init; } = [];
    public IReadOnlyList<int> RemovedPresses { get; init; } = [];
    public int BlockEndSec { get; init; }
    public IReadOnlyList<int> HalfTimeStarts { get; init; } = [];
    public string? Notes { get; init; }
    // Keys of the flags the player has marked checked.
    public IReadOnlyList<string> CheckedFlags { get; init; } = [];
    // What was done with each suggested press, so dismissals outlast a visit.
    public IReadOnlyList<SuggestionVerdictDto> SuggestionVerdicts { get; init; } = [];
}

// One suggested press and what the player did with it. Type is add, drop or
// move (a move drops From and adds Sec); Why is the signal that raised it;
// Verdict is accepted or dismissed. Seconds count from the activity's start.
public record SuggestionVerdictDto(string Key, string Type, int Sec, int? From, string Why, string Verdict, DateTime At);

public record GameplayAnalysisRequest(int BlockStartSeconds, bool Enabled);

public record GameplayNotesRequest(int BlockStartSeconds, string? Notes);

public record GameplayEditsRequest(int BlockStartSeconds, List<int> Add, List<int> Remove);

public record GameplayCheckedRequest(int BlockStartSeconds, List<string> Flags);

public record GameplaySuggestionsRequest(int BlockStartSeconds, List<SuggestionVerdictDto> Verdicts);
