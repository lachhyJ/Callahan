using System.Net;
using System.Text;
using Callahan.Api.Controllers;
using Callahan.Api.DTOs;
using Callahan.Api.Services.Calendar;
using Callahan.Api.Services.Tonight;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;

namespace Callahan.Api.Tests;

// The Tonight widget's payload: exact calendar times, tomorrow's agenda, the weather port
// of Moxie's weather.py, and the keyed route that assembles them.
public class TonightWidgetTests
{
    private const string Key = "test-widget-key-0123456789";
    private static readonly TimeZoneInfo Melbourne = TimeZoneInfo.FindSystemTimeZoneById("Australia/Melbourne");

    // ---- calendar times -----------------------------------------------------------

    [Fact]
    public void ATimedEventKeepsItsStartEndAndLocation()
    {
        const string ics = """
            BEGIN:VCALENDAR
            BEGIN:VEVENT
            UID:a
            DTSTART:20261203T093000
            DTEND:20261203T103000
            SUMMARY:Dentist
            LOCATION:12 High St\, Malvern
            END:VEVENT
            END:VCALENDAR
            """;

        var e = Assert.Single(IcalEventParser.Parse(ics, Melbourne));

        Assert.Equal(new DateTime(2026, 12, 3, 9, 30, 0), e.Start);
        Assert.Equal(new DateTime(2026, 12, 3, 10, 30, 0), e.End);
        Assert.Equal("12 High St, Malvern", e.Location);
    }

    [Fact]
    public void ADurationStandsInForAMissingEnd()
    {
        const string ics = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nDTSTART:20261203T090000\nDURATION:PT1H30M\nSUMMARY:Gym\nEND:VEVENT\nEND:VCALENDAR";

        var e = Assert.Single(IcalEventParser.Parse(ics, Melbourne));

        Assert.Equal(new DateTime(2026, 12, 3, 10, 30, 0), e.End);
    }

    [Theory]
    [InlineData("PT99999999999999999999H")]
    [InlineData("P9999999W")]
    public void AnAbsurdDurationLeavesTheEndUnsetRatherThanFailingTheRead(string duration)
    {
        var ics = $"BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nDTSTART:20261203T090000\nDURATION:{duration}\nSUMMARY:Gym\nEND:VEVENT\nEND:VCALENDAR";

        var e = Assert.Single(IcalEventParser.Parse(ics, Melbourne));

        Assert.Null(e.End);
    }

    [Fact]
    public void AnAllDayEventEndsTheDayAfterItsLastDay()
    {
        const string ics = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nDTSTART;VALUE=DATE:20261203\nDTEND;VALUE=DATE:20261206\nSUMMARY:Trip\nEND:VEVENT\nEND:VCALENDAR";

        var e = Assert.Single(IcalEventParser.Parse(ics, Melbourne));

        Assert.Null(e.Part);
        Assert.Equal(new DateTime(2026, 12, 6), e.End);
    }

    [Fact]
    public void AnExpandedWeeklyEventKeepsItsLengthOnEachDate()
    {
        const string ics = """
            BEGIN:VCALENDAR
            BEGIN:VEVENT
            UID:chilly
            DTSTART:20261203T190000
            DTEND:20261203T210000
            RRULE:FREQ=WEEKLY
            SUMMARY:Chilly training
            END:VEVENT
            END:VCALENDAR
            """;

        var next = IcalEventParser.ParseInRange(ics, Melbourne, new DateOnly(2026, 12, 10), new DateOnly(2026, 12, 10), out _);

        var e = Assert.Single(next);
        Assert.Equal(new DateTime(2026, 12, 10, 19, 0, 0), e.Start);
        Assert.Equal(new DateTime(2026, 12, 10, 21, 0, 0), e.End);
    }

    // ---- agenda -------------------------------------------------------------------

    private static CalendarEvent Timed(string title, int h, int m, int lengthMin, string? where = null)
    {
        var start = new DateTime(2026, 12, 3, h, m, 0);
        var (day, part) = TimeOfDayBuckets.FromStart(start);
        return new CalendarEvent(title, title, day, part, Start: start, End: start.AddMinutes(lengthMin), Location: where);
    }

    private static CalendarEvent AllDay(string title, DateTime first, DateTime endExclusive) =>
        new(title, title, DateOnly.FromDateTime(first), null, Start: first, End: endExclusive);

    [Fact]
    public void TheAgendaListsAllDayFirstThenByStartTime()
    {
        var day = new DateOnly(2026, 12, 3);

        var agenda = TonightAgenda.For(day, [
            Timed("Lunch", 12, 30, 60),
            AllDay("Birthday", new DateTime(2026, 12, 3), new DateTime(2026, 12, 4)),
            Timed("Gym", 7, 0, 60, "Anytime") with { Color = "#CC73E1" },
        ]);

        Assert.Equal(["Birthday", "Gym", "Lunch"], agenda.Select(a => a.Title));
        Assert.True(agenda[0].AllDay);
        Assert.Null(agenda[0].StartMinute);
        Assert.Equal((420, 480, "Anytime", "#CC73E1"), (agenda[1].StartMinute, agenda[1].EndMinute, agenda[1].Location, agenda[1].Color));
    }

    [Fact]
    public void AMultiDayAllDayEventShowsOnEachDayItCoversButNotTheEndDate()
    {
        var trip = AllDay("Trip", new DateTime(2026, 12, 1), new DateTime(2026, 12, 4));

        Assert.Single(TonightAgenda.For(new DateOnly(2026, 12, 3), [trip]));
        Assert.Empty(TonightAgenda.For(new DateOnly(2026, 12, 4), [trip]));
        Assert.Empty(TonightAgenda.For(new DateOnly(2026, 11, 30), [trip]));
    }

    [Fact]
    public void AnEventOnAnotherDayOrBeforeTheCutoffIsNotTomorrows()
    {
        // 01:00 on the 3rd belongs to the 2nd's training day.
        var lateNight = Timed("Flight", 1, 0, 60);
        var otherDay = new CalendarEvent("x", "Elsewhere", new DateOnly(2026, 12, 9), TimeOfDay.Morning,
            Start: new DateTime(2026, 12, 9, 9, 0, 0));

        Assert.Empty(TonightAgenda.For(new DateOnly(2026, 12, 3), [lateNight, otherDay]));
        Assert.Single(TonightAgenda.For(new DateOnly(2026, 12, 2), [lateNight]));
    }

    [Fact]
    public void AnEventReadFromTwoCalendarsListsOnce()
    {
        var e = Timed("Gym", 7, 0, 60);

        Assert.Single(TonightAgenda.For(new DateOnly(2026, 12, 3), [e, e with { Title = "Gym" }]));
    }

    // ---- weather ------------------------------------------------------------------

    [Fact]
    public void TheGeohashMatchesTheKnownReference()
    {
        // The worked example from the geohash spec: (57.64911, 10.40744) -> u4pruydqqvj.
        Assert.Equal("u4pruy", WeatherClient.Geohash(57.64911, 10.40744));
    }

    private sealed class Canned(Func<Uri, (HttpStatusCode, string)> reply) : HttpMessageHandler
    {
        public List<string> Urls { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Urls.Add(request.RequestUri!.ToString());
            var (status, body) = reply(request.RequestUri!);
            return Task.FromResult(new HttpResponseMessage(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") });
        }
    }

    private static string LocationFile(DateTimeOffset updated, string place = "Fitzroy")
    {
        var path = Path.Combine(Path.GetTempPath(), $"phone-location-{Guid.NewGuid():N}.json");
        File.WriteAllText(path, $$"""{"lat": -37.8, "lon": 144.98, "place": "{{place}}", "updated_at": "{{updated:o}}"}""");
        return path;
    }

    private static WeatherClient Client(Canned handler, string locationFile, FakeTimeProvider time, bool homeSet = true) =>
        new(new HttpClient(handler),
            new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Tonight:LocationFile"] = locationFile,
                ["Tonight:HomeLat"] = homeSet ? "-37.80" : "",
                ["Tonight:HomeLon"] = homeSet ? "144.90" : "",
                ["Tonight:HomePlaces"] = homeSet ? "Footscray, Seddon" : null,
            }).Build(),
            time, NullLogger<WeatherClient>.Instance);

    // BOM reports instants; the widget wants the target day's hours in the location's zone.
    private const string BomMeta = """{"data": {"timezone": "Australia/Melbourne", "name": "Fitzroy North"}}""";
    private const string BomDaily = """
        {"data": [
          {"date": "2026-12-02T13:00:00Z", "temp_max": 20, "icon_descriptor": "sunny", "rain": {"chance": 5, "amount": {"min": 0, "max": null}}},
          {"date": "2026-12-03T13:00:00Z", "temp_max": 24, "icon_descriptor": "shower", "rain": {"chance": 80, "amount": {"min": 2, "max": 5}}}
        ]}
        """;
    // 15:00Z on the 3rd is 02:00 on the 4th Melbourne time: before 8am, so it must not count.
    // 05:00Z..09:00Z on the 4th is 16:00-20:00 Melbourne time.
    private const string BomHourly = """
        {"data": [
          {"time": "2026-12-04T05:00:00Z", "temp": 22, "wind": {"gust_speed_kilometre": 18}, "rain": {"chance": 60}},
          {"time": "2026-12-04T07:00:00Z", "temp": 24, "wind": {"gust_speed_kilometre": 33}, "rain": {"chance": 70}},
          {"time": "2026-12-04T09:00:00Z", "temp": 21, "wind": {"gust_speed_kilometre": 25}, "rain": {"chance": 20}},
          {"time": "2026-12-03T15:00:00Z", "temp": 15, "wind": {"gust_speed_kilometre": 90}, "rain": {"chance": 90}}
        ]}
        """;

    [Fact]
    public async Task BomIsTheSourceForAustralianCoordinatesAndFollowsTheBriefingsRules()
    {
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 12, 2, 12, 0, 0, TimeSpan.Zero));
        var handler = new Canned(u => (HttpStatusCode.OK, u.AbsolutePath.EndsWith("/daily") ? BomDaily : u.AbsolutePath.EndsWith("/hourly") ? BomHourly : BomMeta));

        var w = await Client(handler, LocationFile(time.GetUtcNow()), time).ForecastAsync(new DateOnly(2026, 12, 4), default);

        Assert.NotNull(w);
        Assert.Equal("Fitzroy", w.Place);
        Assert.Equal("Showers", w.Word);
        Assert.Equal(24, w.HighC);
        Assert.Equal(33, w.GustKmh); // the 90 km/h reading is outside the target day's 8am-11pm window
        Assert.Equal((80, 2.0, 5.0), (w.RainChance, w.RainMmMin, w.RainMmMax));
        Assert.Equal("Rain likely 4pm-7pm", w.RainWindow); // 4pm (60%) and 6pm (70%) qualify; 8pm (20%) does not
        Assert.Null(w.Note);
        Assert.DoesNotContain(handler.Urls, u => u.Contains("wttr.in"));
    }

    [Fact]
    public async Task AHomePlaceIsLeftOutAndOutsideAustraliaFallsBackToWttr()
    {
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 12, 2, 12, 0, 0, TimeSpan.Zero));
        const string wttr = """
            {"nearest_area": [{"areaName": [{"value": "Seattle"}]}],
             "weather": [{"date": "2026-12-03", "hourly": [
               {"time": "900",  "tempC": "8",  "WindGustKmph": "12", "precipMM": "0.0", "chanceofrain": "10", "weatherDesc": [{"value": "Sunny"}]},
               {"time": "1200", "tempC": "11", "WindGustKmph": "15", "precipMM": "0.0", "chanceofrain": "20", "weatherDesc": [{"value": "Partly cloudy"}]}]}]}
            """;
        var handler = new Canned(u => u.Host.Contains("bom.gov.au") ? (HttpStatusCode.BadRequest, "{}") : (HttpStatusCode.OK, wttr));

        var w = await Client(handler, LocationFile(time.GetUtcNow(), place: "Seattle"), time).ForecastAsync(new DateOnly(2026, 12, 3), default);

        Assert.NotNull(w);
        Assert.Equal(("Seattle", "Partly cloudy", 11, 15), (w.Place, w.Word, w.HighC, w.GustKmh));
        Assert.Null(w.RainWindow);

// Home, or a neighbour GPS rounds to: the place is dropped, as in the briefing.
        var home = await Client(new Canned(u => (HttpStatusCode.OK, u.AbsolutePath.EndsWith("/daily") ? BomDaily : u.AbsolutePath.EndsWith("/hourly") ? BomHourly : BomMeta)),
            LocationFile(time.GetUtcNow(), place: "seddon"), time).ForecastAsync(new DateOnly(2026, 12, 3), default);
        Assert.Null(home!.Place);
    }

    [Fact]
    public async Task ANoLocationFileMeansHomeAndAStaleOneSaysHowOld()
    {
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 12, 2, 12, 0, 0, TimeSpan.Zero));
        var handler = new Canned(u => (HttpStatusCode.OK, u.AbsolutePath.EndsWith("/daily") ? BomDaily : u.AbsolutePath.EndsWith("/hourly") ? BomHourly : BomMeta));

        var none = await Client(handler, Path.Combine(Path.GetTempPath(), "no-such-location.json"), time).ForecastAsync(new DateOnly(2026, 12, 3), default);
        Assert.Null(none!.Note);
        Assert.Contains(handler.Urls, u => u.Contains(WeatherClient.Geohash(-37.80, 144.90))); // home

        handler.Urls.Clear();
        await Client(handler, Path.Combine(Path.GetTempPath(), "no-such-location.json"), time, homeSet: false).ForecastAsync(new DateOnly(2026, 12, 3), default);
        Assert.Contains(handler.Urls, u => u.Contains(WeatherClient.Geohash(-37.81, 144.96))); // the city centre

        var stale = await Client(handler, LocationFile(time.GetUtcNow().AddHours(-72)), time).ForecastAsync(new DateOnly(2026, 12, 3), default);
        Assert.Equal("location 3d old", stale!.Note);
    }

    [Fact]
    public async Task WhenBothSourcesFailTheForecastIsNullNotAnException()
    {
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 12, 2, 12, 0, 0, TimeSpan.Zero));
        var handler = new Canned(_ => (HttpStatusCode.InternalServerError, "{}"));

        Assert.Null(await Client(handler, LocationFile(time.GetUtcNow()), time).ForecastAsync(new DateOnly(2026, 12, 3), default));
    }

    // ---- the route ----------------------------------------------------------------

    private sealed class StubCalendar(IReadOnlyList<CalendarEvent>? agenda, bool down = false) : ICalendarClient
    {
        public bool IsConfigured => true;
        public Task<IReadOnlyList<CalendarEvent>> GetEventsAsync(DateOnly from, DateOnly to, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<CalendarEvent>>([]);
        public Task<IReadOnlyList<CalendarEvent>> GetAgendaAsync(DateOnly from, DateOnly to, CancellationToken ct) =>
            down ? throw new CalendarUnavailableException("down") : Task.FromResult(agenda ?? []);
        public Task CreateEventAsync(string title, DateOnly day, TimeOfDay part, CancellationToken ct) => throw new NotSupportedException();
        public Task MoveEventAsync(CalendarEvent existing, DateOnly day, TimeOfDay part, CancellationToken ct) => throw new NotSupportedException();
        public Task DeleteEventAsync(CalendarEvent existing, CancellationToken ct) => throw new NotSupportedException();
    }

    private sealed class StubWeather(WidgetTonightWeatherDto? result) : IWeatherClient
    {
        public Task<WidgetTonightWeatherDto?> ForecastAsync(DateOnly day, CancellationToken ct) => Task.FromResult(result);
    }

    private static WidgetController Widget(Data.AppDbContext db, string? supplied, ICalendarClient? calendar = null, IWeatherClient? weather = null, TimeProvider? time = null)
    {
        var http = new DefaultHttpContext();
        if (supplied is not null) http.Request.Headers[WidgetController.KeyHeader] = supplied;
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Widget:Key"] = Key }).Build();
        return new WidgetController(db, config, time, calendar, weather) { ControllerContext = new ControllerContext { HttpContext = http } };
    }

    [Theory]
    [InlineData(null)]
    [InlineData("wrong-key")]
    public async Task TheTonightRouteIs404WithoutTheKey(string? supplied)
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);

        Assert.IsType<NotFoundResult>((await Widget(db, supplied).GetTonight()).Result);
    }

    [Fact]
    public async Task TonightLooksAheadToTheNextTrainingDayAndKeepsEachBlockIndependent()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        // 01:00 local on the 3rd is still the 2nd's training day, so tomorrow is the 3rd.
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 12, 3, 1, 0, 0, TimeSpan.Zero));
        var calendar = new StubCalendar([Timed("Gym", 7, 0, 60)]);

        var result = await Widget(db, Key, calendar, new StubWeather(null), time).GetTonight();

        var dto = Assert.IsType<WidgetTonightDto>(Assert.IsType<OkObjectResult>(result.Result).Value);
        Assert.Equal((new DateOnly(2026, 12, 2), new DateOnly(2026, 12, 3)), (dto.Today, dto.Day));
        Assert.Equal("Gym", Assert.Single(dto.Agenda).Title);
        Assert.False(dto.AgendaUnavailable);
        Assert.Null(dto.Weather);
        Assert.NotNull(dto.Week);
    }

    // Today's training day from the 3 am cutoff to midday, the next one otherwise.
    [Theory]
    [InlineData(2, 59, 3)]   // still the 2nd's training day: look ahead to the 3rd
    [InlineData(3, 0, 3)]    // the 3rd has begun: brief on it
    [InlineData(11, 59, 3)]
    [InlineData(12, 0, 4)]   // midday: look ahead to the 4th
    [InlineData(23, 30, 4)]
    public async Task TheMorningShowsTodayAndFromMiddayItLooksAhead(int hour, int minute, int shownDay)
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 12, 3, hour, minute, 0, TimeSpan.Zero));

        var result = await Widget(db, Key, new StubCalendar([]), new StubWeather(null), time).GetTonight();

        var dto = Assert.IsType<WidgetTonightDto>(Assert.IsType<OkObjectResult>(result.Result).Value);
        Assert.Equal(new DateOnly(2026, 12, shownDay), dto.Day);
    }

    [Fact]
    public async Task ADeadCalendarIsFlaggedRatherThanShownAsAnEmptyDay()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);

        var result = await Widget(db, Key, new StubCalendar(null, down: true)).GetTonight();

        var dto = Assert.IsType<WidgetTonightDto>(Assert.IsType<OkObjectResult>(result.Result).Value);
        Assert.True(dto.AgendaUnavailable);
        Assert.Empty(dto.Agenda);
    }
}
