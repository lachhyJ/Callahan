using Callahan.Api.Controllers;
using Callahan.Api.DTOs;
using Callahan.Api.Models;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Tests;

// The phone sends a workout again when the reply to the first save was lost.
public class WorkoutSaveTwiceTests
{
    private static readonly DateTime Start = new DateTime(2026, 11, 6, 7, 15, 30, DateTimeKind.Utc).AddMilliseconds(123);

    [Theory]
    [InlineData(0, false, 1)] // the same workout again
    [InlineData(1, false, 2)] // another one, started a moment later
    [InlineData(0, true, 2)]  // the first was deleted, so this is a new log
    public async Task TheSameWorkoutIsStoredOnce_AsLastSent(int laterByMs, bool firstDeleted, int expectedSessions)
    {
        using var conn = new SqliteConnection("DataSource=:memory:");
        using var db = TestData.OpenDb(conn);
        var bench = new Exercise { Name = "Probe Press", Category = ExerciseCategory.Push };
        db.Exercises.Add(bench);
        await db.SaveChangesAsync();

        async Task<WorkoutSessionDetailDto> SaveAsync(DateTime start, string note, params int[] reps)
        {
            db.ChangeTracker.Clear();
            var result = await new WorkoutSessionsController(db).Create(new CreateWorkoutSessionRequest(
                new DateOnly(2026, 11, 6), null, note, null, start, start.AddHours(1),
                reps.Select((r, i) => new CreateExerciseSetRequest(bench.Id, r, 60m, i, "Normal")).ToList(),
                [new CreateExerciseNoteRequest(bench.Id, note)]));
            return Assert.IsType<WorkoutSessionDetailDto>(Assert.IsType<OkObjectResult>(result.Result).Value);
        }

        var first = await SaveAsync(Start, "first", 8, 8);
        if (firstDeleted) await new WorkoutSessionsController(db).Delete(first.Id);
        var second = await SaveAsync(Start.AddMilliseconds(laterByMs), "second", 8, 9, 10);

        Assert.Equal(expectedSessions, await db.WorkoutSessions.IgnoreQueryFilters().CountAsync());
        Assert.Equal(expectedSessions == 1, first.Id == second.Id);
        Assert.Equal("second", second.Notes);
        Assert.Equal([8, 9, 10], second.Sets.OrderBy(s => s.SetOrder).Select(s => s.Reps));
        Assert.Equal(expectedSessions == 1 ? 3 : 5, await db.ExerciseSets.IgnoreQueryFilters().CountAsync());
        Assert.Equal("second", (await db.ExerciseNotes.IgnoreQueryFilters().SingleAsync(n => n.WorkoutSessionId == second.Id)).Notes);
    }
}
