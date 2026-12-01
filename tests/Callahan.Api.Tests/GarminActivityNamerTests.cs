using Callahan.Api.Models;
using Callahan.Api.Services;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Tests;

// What Callahan queues as an activity's Garmin name once its session type is
// set. Runs against the seeded session types, so a wrong seeded GarminName
// fails here too. The rules: only Garmin's default name or one Callahan set
// may be replaced; the club comes from the season covering the date.
public class GarminActivityNamerTests
{
    // Seeded ids: HS Intervals=1, Easy Aerobic Run=3, Solo=4, Throws=5, Pod=6,
    // Club Training=7, Game=8, Field 1=9.
    [Theory]
    // Garmin default names are replaced.
    [InlineData("Ultimate", "Melbourne Ultimate Disc", "Melbourne", 6, "", null, null, true, "Pod")]
    [InlineData("Ultimate", "Melbourne Ultimate Disc", "Melbourne", 9, "4", null, null, true, "Field 1 + Throws")]
    // Solo alone uses its own name; as an extra it uses the short one; an
    // extra the primary already says is dropped.
    [InlineData("Ultimate", "Melbourne Ultimate Disc", "Melbourne", 4, "", null, null, true, "Throws Solo")]
    [InlineData("Ultimate", "Melbourne Ultimate Disc", "Melbourne", 4, "5", null, null, true, "Throws Solo")]
    [InlineData("Running", "Melbourne Running", "Melbourne", 1, "", null, null, true, "Melbourne - HS Intervals")]
    [InlineData("Running", "Seattle Running", "Seattle", 3, "", null, null, true, "Seattle - Easy Run")]
    // The club comes from the season covering the date, else the type's name.
    [InlineData("Ultimate", "Melbourne Ultimate Disc", "Melbourne", 7, "", "Chilly", null, true, "Chilly Training")]
    [InlineData("Ultimate", "Melbourne Ultimate Disc", "Melbourne", 7, "", null, null, true, "Club Training")]
    // No Garmin location: the default is the bare sport and {city} falls back.
    [InlineData("Running", "Running", null, 3, "", null, null, true, "Easy Aerobic Run")]
    // A name Callahan pushed earlier can be replaced on a re-tag...
    [InlineData("Ultimate", "Pod", "Melbourne", 7, "", "Chilly", "Pod", true, "Chilly Training")]
    [InlineData("Ultimate", "Throws", "Melbourne", 4, "", null, "Throws", true, "Throws Solo")]
    // ...but not when it already matches.
    [InlineData("Ultimate", "Pod", "Melbourne", 6, "", null, "Pod", true, null)]
    // Hand names are never replaced.
    [InlineData("Ultimate", "WTJ Pod", "Melbourne", 6, "", null, null, true, null)]
    [InlineData("Ultimate", "Melbourne Ultimate Disc", "Sydney", 6, "", null, null, true, null)]
    // Games have no GarminName; manual entries have nothing to rename.
    [InlineData("Ultimate", "Melbourne Ultimate Disc", "Melbourne", 8, "", null, null, true, null)]
    [InlineData("Ultimate", "Melbourne Ultimate Disc", "Melbourne", 6, "", null, null, false, null)]
    public async Task QueuesTheExpectedName(
        string type, string garminName, string? location, int primaryId, string extraIds,
        string? club, string? previouslySet, bool fromGarmin, string? expected)
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var date = new DateOnly(2026, 11, 25);

        // A decoy season with another club sits just before the date, and is
        // added first, so a lookup that ignored the date range would pick it.
        db.Seasons.Add(new Season { Name = "Tryouts", StartDate = new DateOnly(2026, 10, 1), EndDate = new DateOnly(2026, 11, 15), ClubName = "Ellipsis" });
        if (club is not null)
            db.Seasons.Add(new Season { Name = "26/27", StartDate = new DateOnly(2026, 11, 16), EndDate = new DateOnly(2027, 4, 18), ClubName = club });
        await db.SaveChangesAsync();

        var types = await db.ActivitySessionTypes.ToDictionaryAsync(t => t.Id);
        var a = new Activity
        {
            Date = date,
            Type = Enum.Parse<ActivityType>(type),
            Source = fromGarmin ? ActivitySource.Garmin : ActivitySource.Manual,
            DurationSeconds = 3600,
            Notes = garminName,
            GarminActivityId = fromGarmin ? "123" : null,
            GarminNameSet = previouslySet,
            RawJson = location is null ? "{}" : $$"""{"locationName":"{{location}}"}""",
            ActivitySessionType = types[primaryId],
        };
        a.SessionTags.Add(new ActivitySessionTag { SessionType = types[primaryId] });
        foreach (var id in extraIds.Split(',', StringSplitOptions.RemoveEmptyEntries).Select(int.Parse))
            a.SessionTags.Add(new ActivitySessionTag { SessionType = types[id] });

        var queued = await GarminActivityNamer.QueueAsync(db, a);

        Assert.Equal(expected, queued);
        Assert.Equal(expected, a.GarminNamePending);
    }
}
