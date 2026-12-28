using System.Globalization;
using System.Text.Json;
using Callahan.Api.DTOs;

namespace Callahan.Api.Services.Tonight;

// The forecast for one day at the phone's last known location, for the Tonight widget.
//
// This is a port of Moxie's weather.py (the briefings' weather line), kept to the same
// rules so the widget and the briefing never disagree: BOM's unofficial API for
// Australian coordinates, wttr.in by coordinates elsewhere or whenever BOM fails, the
// configured home when there is no location yet, the 8am-11pm window in the location's own
// timezone. If weather.py changes, change this too. See the vault's decisions.md,
// "Briefing weather follows the phone" (2026-11-13). Open-Meteo was tried for the
// briefing and its forecast host timed out from the NAS, so it is not used here.
public interface IWeatherClient
{
    // Null when neither source answered; the widget then leaves the weather block out.
    Task<WidgetTonightWeatherDto?> ForecastAsync(DateOnly day, CancellationToken ct);
}

public class WeatherClient(HttpClient http, IConfiguration config, TimeProvider time, ILogger<WeatherClient> logger) : IWeatherClient
{
    private const string Bom = "https://api.weather.bom.gov.au/v1";
    private const int StaleHours = 36;
    private static readonly Loc CityCentre = new(-37.81, 144.96, "Melbourne");

    // Rain-type words win over Windy, like the briefing.
    private static readonly Dictionary<string, string> BomWords = new()
    {
        ["sunny"] = "Sunny", ["clear"] = "Clear", ["mostly_sunny"] = "Mostly sunny",
        ["partly_cloudy"] = "Partly cloudy", ["cloudy"] = "Cloudy", ["hazy"] = "Hazy",
        ["fog"] = "Foggy", ["dusty"] = "Dusty", ["frost"] = "Frost", ["snow"] = "Snow",
        ["windy"] = "Windy", ["light_shower"] = "Showers", ["shower"] = "Showers",
        ["heavy_shower"] = "Rainy", ["light_rain"] = "Rainy", ["rain"] = "Rainy",
        ["storm"] = "Storms", ["cyclone"] = "Cyclone", ["tropicalcyclone"] = "Cyclone",
    };
    private static readonly HashSet<string> SkyWords = ["Sunny", "Clear", "Mostly sunny", "Partly cloudy", "Cloudy", "Hazy"];

    public async Task<WidgetTonightWeatherDto?> ForecastAsync(DateOnly day, CancellationToken ct)
    {
        var (loc, note) = LoadLocation();
        // The briefing script gets 13 s in total; the widget has no such cap, but a slow
        // weather source must not hold up the agenda.
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct);
        budget.CancelAfter(TimeSpan.FromSeconds(13));
        try
        {
            return Finish(await BomAsync(loc, day, budget.Token), note);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            // Outside Australia BOM answers 400, which is the normal switch to wttr.in.
            logger.LogInformation("BOM skipped: {Reason}", ex.Message);
        }
        try
        {
            return Finish(await WttrAsync(loc, day, budget.Token), note);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            logger.LogWarning(ex, "No weather for the Tonight widget");
            return null;
        }
    }

    private WidgetTonightWeatherDto Finish(WidgetTonightWeatherDto w, string? note) =>
        w with { Place = w.Place is { } p && HomePlaces().Contains(p, StringComparer.OrdinalIgnoreCase) ? null : w.Place, Note = note };

    // ---- location -------------------------------------------------------------------

    private record Loc(double Lat, double Lon, string? Place);

    // Set outside the repo, which is public. Without it, no location means the city centre.
    private Loc Home() =>
        double.TryParse(config["Tonight:HomeLat"], CultureInfo.InvariantCulture, out var lat)
        && double.TryParse(config["Tonight:HomeLon"], CultureInfo.InvariantCulture, out var lon)
            ? new Loc(lat, lon, HomePlaces().FirstOrDefault())
            : CityCentre;

    // Home first, then the neighbours GPS rounding flips to around it; the widget drops
    // the place for all of them.
    private string[] HomePlaces() =>
        (config["Tonight:HomePlaces"] ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    // phone-location.json, written nightly by the phone's 3:25 am Shortcut through the
    // NAS's phone-loc gate. No file: home. Older than 36 h: still used, and the note says
    // how old, so a broken push shows up.
    private (Loc Loc, string? Note) LoadLocation()
    {
        var home = Home();
        var path = config["Tonight:LocationFile"] is { Length: > 0 } p ? p : "/app/PhoneLocation/phone-location.json";
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(path));
            var root = doc.RootElement;
            var loc = new Loc(root.GetProperty("lat").GetDouble(), root.GetProperty("lon").GetDouble(),
                root.TryGetProperty("place", out var pl) && pl.ValueKind == JsonValueKind.String ? pl.GetString() : null);
            var updated = DateTimeOffset.Parse(root.GetProperty("updated_at").GetString()!, CultureInfo.InvariantCulture);
            var ageHours = (time.GetUtcNow() - updated).TotalHours;
            if (ageHours <= StaleHours) return (loc, null);
            // Half-to-even, as Python formats it in weather.py, so the two notes agree.
            return (loc, ageHours >= 48
                ? $"location {Math.Round(ageHours / 24, MidpointRounding.ToEven):0}d old"
                : $"location {Math.Round(ageHours, MidpointRounding.ToEven):0}h old");
        }
        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
        {
            return (home, null);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Couldn't read the phone location file");
            return (home, "location file unreadable");
        }
    }

    // ---- BOM ------------------------------------------------------------------------

    private async Task<WidgetTonightWeatherDto> BomAsync(Loc loc, DateOnly day, CancellationToken ct)
    {
        var gh = Geohash(loc.Lat, loc.Lon);
        using var meta = await GetAsync($"{Bom}/locations/{gh}", 4, ct); // HTTP 400 outside Australia
        var data = meta.RootElement.GetProperty("data");
        var tz = TimeZoneInfo.FindSystemTimeZoneById(data.GetProperty("timezone").GetString()!);

        using var daily = await GetAsync($"{Bom}/locations/{gh}/forecasts/daily", 4, ct);
        var dayJson = daily.RootElement.GetProperty("data").EnumerateArray()
            .First(d => LocalDate(d.GetProperty("date").GetString()!, tz) == day);
        using var hourly = await GetAsync($"{Bom}/locations/{gh}/forecasts/hourly", 4, ct);
        var window = hourly.RootElement.GetProperty("data").EnumerateArray()
            .Select(h => (Time: LocalTime(h.GetProperty("time").GetString()!, tz), Json: h))
            .Where(h => DateOnly.FromDateTime(h.Time) == day && h.Time.Hour is >= 8 and < 24)
            .ToList();

        int? high = dayJson.TryGetProperty("temp_max", out var tm) && tm.ValueKind == JsonValueKind.Number ? (int)Math.Round(tm.GetDouble()) : null;
        if (high is null && window.Count > 0) high = (int)Math.Round(window.Max(h => h.Json.GetProperty("temp").GetDouble()));
        var gust = window.Count == 0 ? 0 : window.Max(h => Num(h.Json, "wind", "gust_speed_kilometre") ?? 0);

        var word = dayJson.TryGetProperty("icon_descriptor", out var icon) && icon.GetString() is { } key && BomWords.TryGetValue(key, out var w) ? w : "Sunny";
        if (SkyWords.Contains(word) && gust > 40) word = "Windy";

        var rain = dayJson.TryGetProperty("rain", out var r) ? r : default;
        var chance = (int?)Num(rain, "chance") ?? 0;
        // BOM sends max = null on near-dry days; the amount is still always given.
        var lo = Num(rain, "amount", "min") ?? 0;
        var hi = Num(rain, "amount", "max") ?? 0;

        var wet = window.Where(h => (Num(h.Json, "rain", "chance") ?? 0) >= 50).Select(h => h.Time.Hour).ToList();
        return new WidgetTonightWeatherDto(loc.Place ?? data.GetProperty("name").GetString() ?? "", word, high, (int)Math.Round(gust),
            chance, lo, hi == 0 ? lo : hi, RainWindow(wet), null);
    }

    // ---- wttr.in --------------------------------------------------------------------

    private async Task<WidgetTonightWeatherDto> WttrAsync(Loc loc, DateOnly day, CancellationToken ct)
    {
        using var doc = await GetAsync(
            string.Create(CultureInfo.InvariantCulture, $"https://wttr.in/{loc.Lat},{loc.Lon}?format=j1"), 10, ct);
        var root = doc.RootElement;
        // wttr.in's days and hours are local to the location.
        var dayJson = root.GetProperty("weather").EnumerateArray()
            .First(d => DateOnly.ParseExact(d.GetProperty("date").GetString()!, "yyyy-MM-dd", CultureInfo.InvariantCulture) == day);
        var window = dayJson.GetProperty("hourly").EnumerateArray()
            .Where(h => int.Parse(h.GetProperty("time").GetString()!, CultureInfo.InvariantCulture) is >= 800 and <= 2300).ToList();
        if (window.Count == 0) throw new InvalidOperationException("no daytime data");

        var high = window.Max(h => int.Parse(h.GetProperty("tempC").GetString()!, CultureInfo.InvariantCulture));
        var gust = window.Max(h => int.Parse(h.GetProperty("WindGustKmph").GetString()!, CultureInfo.InvariantCulture));
        var totalRain = window.Sum(h => double.Parse(h.GetProperty("precipMM").GetString()!, CultureInfo.InvariantCulture));
        var maxChance = window.Max(h => int.Parse(h.GetProperty("chanceofrain").GetString()!, CultureInfo.InvariantCulture));

        string word;
        if (totalRain > 0.2) word = "Rainy";
        else if (gust > 40) word = "Windy";
        else
        {
            var midday = window.MinBy(h => Math.Abs(int.Parse(h.GetProperty("time").GetString()!, CultureInfo.InvariantCulture) - 1200))!;
            var desc = midday.GetProperty("weatherDesc")[0].GetProperty("value").GetString()?.ToLowerInvariant() ?? "";
            word = desc.Contains("overcast") ? "Cloudy" : desc.Contains("cloud") ? "Partly cloudy"
                : desc.Contains("fog") || desc.Contains("mist") ? "Foggy" : "Sunny";
        }

        var wet = window.Where(h => int.Parse(h.GetProperty("chanceofrain").GetString()!, CultureInfo.InvariantCulture) >= 50)
            .Select(h => int.Parse(h.GetProperty("time").GetString()!, CultureInfo.InvariantCulture) / 100).ToList();
        var place = loc.Place ?? root.GetProperty("nearest_area")[0].GetProperty("areaName")[0].GetProperty("value").GetString() ?? "";
        return new WidgetTonightWeatherDto(place, word, high, gust, maxChance, Math.Round(totalRain, 1), Math.Round(totalRain, 1), RainWindow(wet), null);
    }

    // ---- helpers --------------------------------------------------------------------

    private async Task<JsonDocument> GetAsync(string url, int capSeconds, CancellationToken ct)
    {
        using var cap = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cap.CancelAfter(TimeSpan.FromSeconds(capSeconds));
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        req.Headers.TryAddWithoutValidation("User-Agent", "Mozilla/5.0");
        using var res = await http.SendAsync(req, cap.Token);
        res.EnsureSuccessStatusCode();
        return JsonDocument.Parse(await res.Content.ReadAsStringAsync(cap.Token));
    }

    private static double? Num(JsonElement e, params string[] path)
    {
        foreach (var p in path)
        {
            if (e.ValueKind != JsonValueKind.Object || !e.TryGetProperty(p, out e)) return null;
        }
        return e.ValueKind == JsonValueKind.Number ? e.GetDouble() : null;
    }

    private static DateTime LocalTime(string iso, TimeZoneInfo tz) =>
        TimeZoneInfo.ConvertTime(DateTimeOffset.Parse(iso, CultureInfo.InvariantCulture), tz).DateTime;

    private static DateOnly LocalDate(string iso, TimeZoneInfo tz) => DateOnly.FromDateTime(LocalTime(iso, tz));

    // "Rain likely 3-7pm" from the hours with a 50% or better chance; null if none, and
    // the first and last hours only, since a split day is rare and "3-7pm" reads fine.
    private static string? RainWindow(List<int> hours)
    {
        if (hours.Count == 0) return null;
        var from = hours.Min();
        var to = hours.Max() + 1;
        return from == to - 1 ? $"Rain likely around {Hour(from)}" : $"Rain likely {Hour(from)}-{Hour(to)}";
    }

    private static string Hour(int h) => (h % 12 == 0 ? 12 : h % 12) + (h is >= 12 and < 24 ? "pm" : "am");

    private const string Base32 = "0123456789bcdefghjkmnpqrstuvwxyz";

    // BOM locations are addressed by a 6-character geohash.
    public static string Geohash(double lat, double lon, int precision = 6)
    {
        double[] latR = [-90, 90], lonR = [-180, 180];
        var result = new char[precision];
        int n = 0, ch = 0, bit = 0;
        var even = true;
        while (n < precision)
        {
            var range = even ? lonR : latR;
            var v = even ? lon : lat;
            var mid = (range[0] + range[1]) / 2;
            if (v >= mid) { ch = (ch << 1) | 1; range[0] = mid; } else { ch <<= 1; range[1] = mid; }
            even = !even;
            if (++bit == 5) { result[n++] = Base32[ch]; ch = 0; bit = 0; }
        }
        return new string(result);
    }
}
