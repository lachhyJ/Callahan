using Callahan.Api.DTOs;
using Callahan.Api.Services.Calendar;

namespace Callahan.Api.Services.Tonight;

// Tomorrow's events for the Tonight widget, time-ordered. The widget lays them out as a
// day grid itself; the server only picks and orders them.
public static class TonightAgenda
{
    public const int MaxEvents = 12;

    // Events on `day`, all-day ones first, then by start. An all-day event covers every
    // day from its start up to (not including) its end, so a three-day trip shows on
    // each of them. A timed event belongs to the training day it starts on (before 3 am
    // is the day before), which is what CalendarEvent.Day already is.
    public static List<WidgetTonightEventDto> For(DateOnly day, IEnumerable<CalendarEvent> events)
    {
        var midnight = day.ToDateTime(TimeOnly.MinValue);
        return events
            .Where(e => Covers(e, day))
            .Select(e => (Event: e, Start: e.Start))
            .DistinctBy(x => (x.Event.Uid, x.Start))
            .OrderBy(x => x.Event.Part is null ? 0 : 1)
            .ThenBy(x => x.Start)
            .ThenBy(x => x.Event.Title, StringComparer.OrdinalIgnoreCase)
            .Take(MaxEvents)
            .Select(x => x.Event.Part is null
                ? new WidgetTonightEventDto(x.Event.Title, null, null, true, x.Event.Location, x.Event.Color)
                : new WidgetTonightEventDto(
                    x.Event.Title,
                    Minutes(x.Start, midnight),
                    x.Event.End is { } end ? Minutes(end, midnight) : null,
                    false, x.Event.Location, x.Event.Color))
            .ToList();
    }

    private static bool Covers(CalendarEvent e, DateOnly day)
    {
        if (e.Part is not null) return e.Day == day;
        // All-day with no times (an older-style event): fall back to its own day.
        if (e.Start is not { } start) return e.Day == day;
        var first = DateOnly.FromDateTime(start);
        var after = e.End is { } end ? DateOnly.FromDateTime(end) : first.AddDays(1);
        return first <= day && day < after;
    }

    private static int? Minutes(DateTime? t, DateTime midnight) =>
        t is { } v ? (int)Math.Round((v - midnight).TotalMinutes) : null;
}
