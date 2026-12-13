using System.Text.Json;
using Callahan.Api.Data;
using Callahan.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Services;

// Works out what a Garmin activity should be called once its session type is
// set, and whether Callahan may rename it at all.
//
// Only Garmin's own default name ("Melbourne Ultimate Disc", "Melbourne
// Running") or a name Callahan pushed earlier is ever replaced. A hand-typed
// Garmin name carries what Callahan has no field for (opponent, which club at
// a tryout, pod group, camp block), so it always wins.
//
// The push itself happens in the sync container (garmin_sync.py
// cmd_push_names), which checks the live Garmin name again before writing.
public static class GarminActivityNamer
{
    // Garmin's default title is "<locationName> <sport label>".
    private static string? SportLabel(ActivityType type) => type switch
    {
        ActivityType.Running => "Running",
        ActivityType.Ultimate => "Ultimate Disc",
        _ => null,
    };

    public static string? LocationName(string? rawJson)
    {
        if (string.IsNullOrWhiteSpace(rawJson)) return null;
        try
        {
            using var doc = JsonDocument.Parse(rawJson);
            return doc.RootElement.ValueKind == JsonValueKind.Object
                && doc.RootElement.TryGetProperty("locationName", out var loc)
                && loc.ValueKind == JsonValueKind.String
                && !string.IsNullOrWhiteSpace(loc.GetString())
                ? loc.GetString()
                : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public static string? DefaultName(ActivityType type, string? locationName)
    {
        var sport = SportLabel(type);
        if (sport is null) return null;
        return locationName is null ? sport : $"{locationName} {sport}";
    }

    public static bool IsRenameable(Activity a)
    {
        if (a.Notes is null) return false;
        if (a.GarminNameSet is not null && a.Notes == a.GarminNameSet) return true;
        return a.Notes == DefaultName(a.Type, LocationName(a.RawJson));
    }

    // A type's GarminName with its placeholders filled. Falls back to the
    // type's own Name when a placeholder can't be filled (no season club, no
    // Garmin location), and null when the type has no GarminName.
    // asExtra: the type is an extra tag, so its GarminExtraName is used when it
    // has one (Solo is "Throws Solo" alone but "+ Throws" after Field 1).
    public static string? Render(ActivitySessionType type, string? club, string? city, bool asExtra = false)
    {
        var template = asExtra && !string.IsNullOrWhiteSpace(type.GarminExtraName) ? type.GarminExtraName : type.GarminName;
        if (string.IsNullOrWhiteSpace(template)) return null;
        if ((template.Contains("{club}") && string.IsNullOrWhiteSpace(club))
            || (template.Contains("{city}") && string.IsNullOrWhiteSpace(city)))
        {
            return type.Name;
        }
        return template.Replace("{club}", club).Replace("{city}", city);
    }

    // Primary's name, then each extra tag's name joined with " + " in sort
    // order ("Field 1 + Throws"). An extra already said by an earlier part is
    // dropped ("Throws Solo", not "Throws Solo + Throws"). Null when the
    // primary has no GarminName.
    public static string? DesiredName(Activity a, string? club)
    {
        var primary = a.ActivitySessionType;
        if (primary is null) return null;
        if (primary.Name == GameTypeName) return GameName(a.Tournament?.Name, a.Opponent);
        var city = LocationName(a.RawJson);
        var head = Render(primary, club, city);
        if (head is null) return null;

        var parts = new List<string> { head };
        foreach (var tag in a.SessionTags
                     .Select(t => t.SessionType)
                     .Where(t => t is not null && t.Id != primary.Id)
                     .OrderBy(t => t!.SortOrder).ThenBy(t => t!.Id))
        {
            var part = Render(tag!, club, city, asExtra: true);
            if (part is not null && !parts.Any(p => p.Contains(part))) parts.Add(part);
        }
        return string.Join(" + ", parts);
    }

    public const string GameTypeName = "Game";

    // "Melb Tourney 26 vs Mudlarks": the tournament's own name, so the year and
    // edition show when scrolling Garmin. Null until both are known; a game
    // outside a tournament has nothing Callahan could add to the name.
    public static string? GameName(string? tournament, string? opponent)
    {
        if (string.IsNullOrWhiteSpace(tournament) || string.IsNullOrWhiteSpace(opponent)) return null;
        return $"{tournament.Trim()} vs {opponent.Trim()}";
    }

    // The opponent out of a hand-typed name like "MT26 vs Jugger": whatever
    // follows the first " vs ". Null when the name has no such part.
    public static string? OpponentFromName(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return null;
        var at = name.IndexOf(" vs ", StringComparison.OrdinalIgnoreCase);
        if (at < 0) return null;
        var rest = name[(at + 4)..].Trim();
        return rest.Length == 0 ? null : rest;
    }

    public static Task<string?> ClubForAsync(AppDbContext db, DateOnly date) =>
        db.Seasons
            .Where(s => s.StartDate <= date && date <= s.EndDate && s.ClubName != null)
            .OrderByDescending(s => s.StartDate)
            .Select(s => s.ClubName)
            .FirstOrDefaultAsync();

    // Sets or clears a.GarminNamePending. Needs ActivitySessionType and
    // SessionTags.SessionType loaded. Returns the queued name, or null.
    public static async Task<string?> QueueAsync(AppDbContext db, Activity a)
    {
        // A name typed by hand and not yet pushed outranks anything derived.
        // (GarminNameManual is only ever true alongside a pending name: the
        // push report clears both together.)
        if (a.GarminNameManual && a.GarminNamePending is not null) return null;

        a.GarminNamePending = null;
        if (a.GarminActivityId is null || !IsRenameable(a)) return null;
        if (a.Tournament is null && a.TournamentId is not null)
            await db.Entry(a).Reference(x => x.Tournament).LoadAsync();

        var desired = DesiredName(a, await ClubForAsync(db, a.Date));
        if (desired is null || desired == a.Notes) return null;

        a.GarminNamePending = desired;
        return desired;
    }
}
