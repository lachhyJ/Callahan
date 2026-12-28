using Callahan.Api.Data;
using Callahan.Api.Models;
using Callahan.Api.Services;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Tests;

public class DevSeedTests : IDisposable
{
    private readonly SqliteConnection _connection = new("DataSource=:memory:");

    public void Dispose()
    {
        _connection.Dispose();
        GC.SuppressFinalize(this);
    }

    // Finishers are HasData catalog content: nothing re-inserts them once the
    // migration has applied, so a seed that deletes them empties the endpoint
    // for good.
    [Fact]
    public async Task Seed_leaves_the_finisher_catalog_alone()
    {
        _connection.Open();
        using var db = TestData.OpenDb(_connection);
        var before = await db.Finishers.CountAsync();
        Assert.True(before > 0);

        await DevSeed.RunAsync(db, TimeProvider.System);

        Assert.Equal(before, await db.Finishers.CountAsync());
    }

    // The e2e screenshots compare exactly, so two fresh databases seeded on the
    // same day must hold the same data. Ids are left out (only links use them), and so is
    // CreatedAt, which stays on the wall clock.
    [Fact]
    public async Task Seeding_two_databases_on_the_same_day_gives_the_same_data()
    {
        Assert.Equal(await SeededRows(), await SeededRows());
    }

    [Fact]
    public async Task Seeding_again_clears_soft_deleted_rows_too()
    {
        using var db = TestData.OpenDb(_connection);
        await DevSeed.RunAsync(db, Clock);
        (await db.WorkoutSessions.FirstAsync()).DeletedAt = DateTime.UtcNow;
        (await db.Activities.FirstAsync()).DeletedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();

        await DevSeed.RunAsync(db, Clock);

        Assert.False(await db.WorkoutSessions.IgnoreQueryFilters().AnyAsync(s => s.DeletedAt != null));
        Assert.False(await db.Activities.IgnoreQueryFilters().AnyAsync(a => a.DeletedAt != null));
    }

    private static readonly TimeProvider Clock = FixedTimeProvider.Melbourne(new DateTime(2026, 9, 8, 12, 0, 0));

    private static async Task<List<string>> SeededRows()
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        await DevSeed.RunAsync(db, Clock);
        db.ChangeTracker.Clear();
        List<string> rows =
        [
            .. Rows(db, await db.WorkoutSessions.OrderBy(x => x.Id).ToListAsync()),
            .. Rows(db, await db.ExerciseSets.OrderBy(x => x.Id).ToListAsync()),
            .. Rows(db, await db.Activities.OrderBy(x => x.Id).ToListAsync()),
            .. Rows(db, await db.DailyWellness.OrderBy(x => x.Id).ToListAsync()),
        ];
        Assert.All(["WorkoutSession", "ExerciseSet", "Activity", "DailyWellness"],
            type => Assert.Contains(rows, r => r.StartsWith(type + ":")));
        return rows;
    }

    private static IEnumerable<string> Rows<T>(AppDbContext db, List<T> entities) where T : class
    {
        var columns = db.Model.FindEntityType(typeof(T))!.GetProperties()
            .Where(p => !p.IsPrimaryKey() && !p.IsForeignKey() && p.Name != nameof(DailyWellness.CreatedAt)).ToList();
        return entities.Select(e =>
            $"{typeof(T).Name}: " + string.Join(", ", columns.Select(p => $"{p.Name}={db.Entry(e).Property(p.Name).CurrentValue}")));
    }
}
