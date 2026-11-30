namespace Callahan.Api.DTOs;

public record ExerciseSetDto(int Id, int ExerciseId, string ExerciseName, int Reps, decimal WeightKg, int SetOrder, string SetType, int? DurationSeconds = null, DateTime? CompletedAt = null);

public record ExerciseNoteDto(int ExerciseId, string ExerciseName, string Notes);

public record WorkoutSessionSummaryDto(int Id, DateOnly Date, string? Name, string? Notes, int SetCount, string? TemplateName, string? TemplateSubtitle, DateTime? StartedAt, DateTime? FinishedAt, string? CategorySummary);

public record WorkoutSessionDetailDto(int Id, DateOnly Date, string? Name, string? Notes, DateTime? StartedAt, DateTime? FinishedAt, string? TemplateName, string? TemplateSubtitle, string? CategorySummary, List<ExerciseSetDto> Sets, List<ExerciseNoteDto> ExerciseNotes, GarminStrengthDto? Garmin);

// The Garmin side of a WorkoutSession, once matched - null on every session
// without a linked Garmin strength activity.
public record GarminStrengthDto(int? DurationSeconds, int? Calories, int? AvgHeartRate, decimal? ActivityTrainingLoad, decimal? AerobicTrainingEffect, decimal? AnaerobicTrainingEffect, string? TrainingEffectLabel);

public record UpdateWorkoutSessionNameRequest(string? Name);

public record DeletedWorkoutSessionDto(int Id, DateOnly Date, string? Name, int SetCount, string? TemplateName, string? TemplateSubtitle, string? CategorySummary, DateTime DeletedAt);

public record CreateExerciseSetRequest(int ExerciseId, int Reps, decimal WeightKg, int SetOrder, string SetType, int? DurationSeconds = null, DateTime? CompletedAt = null);

public record CreateExerciseNoteRequest(int ExerciseId, string Notes);

public record CreateWorkoutSessionRequest(
    DateOnly Date,
    string? Name,
    string? Notes,
    int? WorkoutTemplateId,
    DateTime? StartedAt,
    DateTime? FinishedAt,
    List<CreateExerciseSetRequest> Sets,
    List<CreateExerciseNoteRequest>? ExerciseNotes);


// The heart-rate stream for one gym session. T is seconds from StartEpochMs;
// only seconds with a reading are present, so gaps are real.
public record HeartRateStreamDto(long StartEpochMs, List<int> T, List<int> Hr);
