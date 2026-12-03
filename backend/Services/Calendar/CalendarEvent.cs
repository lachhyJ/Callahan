namespace Callahan.Api.Services.Calendar;

// One event from the Training calendar, reduced to what the planner uses: the
// training day it falls on and the part of the day. The start is wall-clock time in
// whatever zone the event was made in - "morning" means the same thing on the
// Seattle trip as at home, so a TZID is deliberately ignored. A UTC time (Z) is the
// exception: it has no wall clock of its own, so it is read in the user's zone.
public record CalendarEvent(
    string Uid,
    string Title,
    DateOnly Day,
    // Null for an all-day event, which has no part of the day.
    TimeOfDay? Part,
    string? ETag = null,
    string? Href = null,
    // The event's whole iCalendar resource as read, so a move can change the time and
    // leave everything else (notes, alarms, a time zone) as it was.
    string? Ics = null,
    // Exact wall-clock start and end, for the Tonight agenda. Null when an event was built
    // without them (the planner never needs them). An all-day event has Part == null and
    // an exclusive End on the day after it finishes.
    DateTime? Start = null,
    DateTime? End = null,
    string? Location = null,
    // The calendar's own colour ("#RRGGBB"), set only on the Tonight agenda's read.
    string? Color = null);
