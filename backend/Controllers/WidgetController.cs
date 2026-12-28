using System.Security.Cryptography;
using System.Text;
using Callahan.Api.Data;
using Callahan.Api.DTOs;
using Callahan.Api.Services;
using Callahan.Api.Services.Calendar;
using Callahan.Api.Services.Tonight;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Controllers;

// Feeds the iOS home screen widget. The widget is its own process and free
// provisioning gives it no App Group, so it can't borrow the app's login JWT;
// it carries this one narrow key instead. The key authenticates exactly this
// route and nothing else - it is not a bearer token and the auth middleware
// never sees it, which is why the route opts out of the fallback policy and
// checks the header itself.
//
// Every failure is a 404, including "no key configured", so the route is
// indistinguishable from one that doesn't exist (same posture as dev-login).
//
// Tonight has a key of its own (Widget:TonightKey), because it alone carries the
// calendar, sleep and the area the forecast is for. While that is unset it takes
// the shared key, so the widget keeps working until both ends have the new one.
[ApiController]
[AllowAnonymous]
[EnableRateLimiting("widget")]
[Route("api/widget")]
public class WidgetController : ControllerBase
{
    public const string KeyHeader = "X-Widget-Key";

    // A status older than this is better shown (the widget flags it as stale)
    // than hidden, but past two weeks it says nothing about now.
    private const int WindowDays = 14;

    // How many daily ACWR readings the training-status sparkline gets.
    private const int TrendPoints = 7;

    private readonly AppDbContext _db;
    private readonly IConfiguration _config;
    private readonly TimeProvider _time;
    private readonly ICalendarClient? _calendar;
    private readonly IWeatherClient? _weather;

    public WidgetController(AppDbContext db, IConfiguration config, TimeProvider? time = null, ICalendarClient? calendar = null, IWeatherClient? weather = null)
    {
        _weather = weather;
        _db = db;
        _config = config;
        _time = time ?? TimeProvider.System;
        _calendar = calendar;
    }

    // Newest day that has a status, not "latest readable" like /wellness/latest:
    // that one keys off sleep/HRV and would skip a status-only row.
    [HttpGet("training-status")]
    public async Task<ActionResult<WidgetTrainingStatusDto>> GetTrainingStatus()
    {
        if (!KeyMatches()) return NotFound();

        var status = await LoadTrainingStatusAsync();
        return status is null ? NoContent() : Ok(status);
    }

    private async Task<WidgetTrainingStatusDto?> LoadTrainingStatusAsync()
    {
        var cutoff = _time.Today().AddDays(-WindowDays);
        var row = await _db.DailyWellness
            .Where(w => w.Date >= cutoff && w.TrainingStatusCode != null)
            .OrderByDescending(w => w.Date)
            .Select(w => new WidgetTrainingStatusDto(
                w.Date, w.TrainingStatusCode!.Value, w.AcwrRatio, w.AcuteLoad, w.ChronicLoad))
            .FirstOrDefaultAsync();

        if (row is null) return null;

        // Up to a week of ACWR readings ending on the status day, for the sparkline.
        var trendFrom = row.Date.AddDays(-WindowDays);
        var readings = await _db.DailyWellness
            .Where(w => w.Date <= row.Date && w.Date > trendFrom && w.AcwrRatio != null)
            .OrderByDescending(w => w.Date)
            .Take(TrendPoints)
            .Select(w => new { w.Date, Acwr = w.AcwrRatio!.Value })
            .ToListAsync();
        return row with { Trend = readings.OrderBy(r => r.Date).Select(r => r.Acwr).ToList() };
    }

    // How much of the program's week is done, from what was logged (see
    // WeekSoFarBuilder). "Today" is the training day (3 am cutoff, in the
    // user-switchable zone), sent back so the widget never works it out from the
    // device clock; the week is the Monday-Sunday around it.
    [HttpGet("week")]
    public async Task<ActionResult<WidgetWeekDto>> GetWeek(CancellationToken ct = default)
    {
        if (!KeyMatches()) return NotFound();

        var today = CalendarDates.TrainingDay(_time.LocalNow());
        return Ok(await WeekSoFarLoader.LoadAsync(_db, today, _calendar, ct));
    }

    // The whole live quote list for the lock-screen widget. An empty list is a normal
    // state (nothing added yet), so it is a 200 with [] rather than a 204.
    [HttpGet("quotes")]
    public async Task<ActionResult<List<WidgetQuoteDto>>> GetQuotes()
    {
        if (!KeyMatches()) return NotFound();

        var quotes = await _db.Quotes
            .OrderBy(q => q.Id)
            .Select(q => new WidgetQuoteDto(q.Id, q.Text, q.PinnedAt != null))
            .ToListAsync();
        return Ok(quotes);
    }

    // Everything the Tonight widget shows, in one payload. "Tomorrow" is the training day
    // after today's (3 am cutoff), so a widget opened at 1 am still looks ahead to the
    // day that is about to start. Each block fails on its own: a dead calendar or weather
    // source leaves that block empty and the rest intact.
    [HttpGet("tonight")]
    public async Task<ActionResult<WidgetTonightDto>> GetTonight(CancellationToken ct = default)
    {
        if (!Matches(Request, TonightKey(_config))) return NotFound();

        var now = _time.LocalNow();
        var today = CalendarDates.TrainingDay(now);
        var day = ShowsToday(now) ? today : today.AddDays(1);

        // Fetched together: the calendar and weather are slow, the database is not.
        var agendaTask = LoadAgendaAsync(day, ct);
        var weatherTask = _weather is null ? Task.FromResult<WidgetTonightWeatherDto?>(null) : _weather.ForecastAsync(day, ct);

        // Week as of the shown day: its Planned chip on that day is the planned session,
        // and Left is what is still to do from then. Crossing into a new week resets both.
        var week = await WeekSoFarLoader.LoadAsync(_db, day, _calendar, ct);
        var status = await LoadTrainingStatusAsync();
        var recovery = await _db.DailyWellness
            .Where(w => w.Date >= today.AddDays(-2) && w.SleepSeconds != null)
            .OrderByDescending(w => w.Date)
            .Select(w => new WidgetTonightRecoveryDto(w.Date, w.SleepSeconds, w.SleepScore, w.HrvLastNightAvg, w.HrvWeeklyAvg, w.HrvStatus))
            .FirstOrDefaultAsync(ct);
        var quotes = await _db.Quotes
            .OrderBy(q => q.Id)
            .Select(q => new WidgetQuoteDto(q.Id, q.Text, q.PinnedAt != null))
            .ToListAsync(ct);

        var (agenda, unavailable) = await agendaTask;
        return Ok(new WidgetTonightDto(today, day, agenda, unavailable, week, status, recovery, await weatherTask, quotes));
    }

    // From the 3 am cutoff until midday the widget is a morning briefing for the day
    // under way; from midday, through the evening and past midnight, it looks ahead to
    // the next training day.
    public const int TonightLooksAheadFromHour = 12;

    internal static bool ShowsToday(DateTime localNow) =>
        localNow.Hour >= CalendarDates.TrainingDayCutoffHour && localNow.Hour < TonightLooksAheadFromHour;

    private async Task<(List<WidgetTonightEventDto> Agenda, bool Unavailable)> LoadAgendaAsync(DateOnly day, CancellationToken ct)
    {
        if (_calendar is not { IsConfigured: true }) return ([], false);
        try
        {
            // A week back, so a multi-day all-day event that began earlier still shows.
            var events = await _calendar.GetAgendaAsync(day.AddDays(-7), day, ct);
            return (TonightAgenda.For(day, events), false);
        }
        catch (CalendarUnavailableException)
        {
            return ([], true);
        }
    }

    private bool KeyMatches() => Matches(Request, _config["Widget:Key"]);

    private static string? TonightKey(IConfiguration config) =>
        config["Widget:TonightKey"] is { Length: > 0 } own ? own : config["Widget:Key"];

    // Decides which rate-limit bucket a request spends (Program.cs).
    public static bool AnyKeyMatches(HttpRequest request, IConfiguration config) =>
        Matches(request, config["Widget:Key"]) || Matches(request, TonightKey(config));

    private static bool Matches(HttpRequest request, string? configured)
    {
        if (string.IsNullOrEmpty(configured)) return false;

        var supplied = request.Headers[KeyHeader].ToString();
        if (supplied.Length == 0) return false;

        // FixedTimeEquals needs equal lengths; hashing first makes the length of
        // the real key irrelevant and keeps the comparison constant-time.
        var a = SHA256.HashData(Encoding.UTF8.GetBytes(configured));
        var b = SHA256.HashData(Encoding.UTF8.GetBytes(supplied));
        return CryptographicOperations.FixedTimeEquals(a, b);
    }
}
