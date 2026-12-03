namespace Callahan.Api.DTOs;

// What the iOS home screen widget gets: the status code and the load figures
// behind it, nothing else. Labels and colours stay client-side, as on the web.
public record WidgetTrainingStatusDto(
    DateOnly Date,
    int Code,
    double? AcwrRatio,
    int? AcuteLoad,
    int? ChronicLoad,
    // The recent daily ACWR values ending at `Date`, oldest first, for the overview
    // widget's sparkline. Null on a payload built without it.
    List<double>? Trend = null);

// The lock-screen quotes widget: the whole live list, id and text. The widget picks
// the day's quote itself (see QuotePicker.swift) so it can keep rotating offline;
// a pinned quote overrides the rotation.
public record WidgetQuoteDto(int Id, string Text, bool Pinned);

// The "this week" widget: how much of the program's week has been done, by what was
// logged, not by the planner's day-by-day matching. `TrainingDay` comes from the
// server (3 am cutoff, the user-switchable zone) so the widget never works out
// "today" from the device clock.
public record WidgetTallyDto(int Done, int Total);

// One thing on a day. `Short` is the chip text (G1, F2, Pod, Run). A logged chip has
// `Plan` null and `Counted` saying whether it filled one of the program's sessions. A
// program session not yet done this week, on the day the Training calendar has it,
// has `Plan` "Planned", or "Overdue" once that day has passed. Older widget builds
// ignore `Plan` and draw such a chip as an uncounted outline.
public record WidgetChipDto(string Short, bool Counted, string? Plan = null);

public record WidgetWeekDayDto(int DayOfWeek, List<WidgetChipDto> Chips);

// `Left` names the program sessions still to do, in program order ("Field 2").
public record WidgetWeekDto(
    DateOnly WeekStart,
    DateOnly TrainingDay,
    WidgetTallyDto Gym,
    WidgetTallyDto Field,
    List<string> Left,
    List<WidgetWeekDayDto> Days,
    WidgetDistanceDto? Distance = null);

// Distance covered this week and last, for the overview widget: every activity with a
// recorded distance (runs and Ultimate alike), by weekday so the widget can compare a
// day with the same day last week. `Km` / `LastWeekKm` are null for a day with none.
public record WidgetDistanceDayDto(int DayOfWeek, double? Km, double? LastWeekKm);

public record WidgetDistanceDto(double WeekKm, double LastWeekKm, List<WidgetDistanceDayDto> Days);

// The Tonight widget (Sleep Focus page): everything it shows, built server-side so the
// widget only renders. `Day` is the day shown: today's training day from 3 am to midday
// (a morning briefing), the next one otherwise (the bedtime look-ahead). Sent back so the
// widget never works it out from the device clock; it says "Today" when Day == Today. Any block can
// be null or empty when its source is down; the widget leaves it out rather than failing.
public record WidgetTonightDto(
    DateOnly Today,
    DateOnly Day,
    List<WidgetTonightEventDto> Agenda,
    // True when a calendar is configured but couldn't be read, so "nothing on" isn't shown
    // as if it were a fact.
    bool AgendaUnavailable,
    WidgetWeekDto? Week,
    WidgetTrainingStatusDto? Status,
    WidgetTonightRecoveryDto? Recovery,
    WidgetTonightWeatherDto? Weather,
    // The whole live list; the widget picks the day's quote itself (see QuotePicker.swift).
    List<WidgetQuoteDto> Quotes);

// Wall-clock minutes from midnight on the day, not instants: calendar times in this app
// are wall-clock (see CalendarEvent), so "9am" reads as 9am on a trip too. `EndMinute`
// can pass 1440 for an event that runs past midnight. Both are null for an all-day event.
// `Color` is the event's calendar colour as "#RRGGBB", null when the server didn't send one.
public record WidgetTonightEventDto(string Title, int? StartMinute, int? EndMinute, bool AllDay, string? Location, string? Color = null);

// Last night's sleep and HRV against the baseline Garmin already supplies. Not the
// readiness insight's wording: the widget has room for the figures, not the sentence.
public record WidgetTonightRecoveryDto(
    DateOnly Date,
    int? SleepSeconds,
    int? SleepScore,
    int? HrvLastNight,
    int? HrvWeeklyAvg,
    string? HrvStatus);

// One day's forecast for the phone's location. `Place` is null at home. `Note` says the
// location is stale ("location 2d old"). `RainWindow` is the span of hours with a 50%
// chance or better ("Rain likely 3pm-7pm"), null on a dry day.
public record WidgetTonightWeatherDto(
    string? Place,
    string Word,
    int? HighC,
    int GustKmh,
    int RainChance,
    double RainMmMin,
    double RainMmMax,
    string? RainWindow,
    string? Note);
