using Callahan.Api.Data;
using Callahan.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Services;

// Permanently removes soft-deleted sessions, activities and quotes once their
// recovery window has passed. SoftDeletePurgeService runs it daily, so an
// expired row can outlive its window by up to a day: anything that lists or
// restores deleted rows has to apply Cutoff itself.
public class SoftDeletePurger(AppDbContext db, TimeProvider time)
{
    public const int RecoveryWindowDays = 7;

    // DeletedAt of the bare row left behind for a Garmin recording: only its id,
    // so a later sync knows it was deleted here and doesn't bring it back.
    public static readonly DateTime Forgotten = DateTime.MinValue;

    // Rows deleted before this are gone as far as the user is concerned.
    public static DateTime Cutoff(DateTime utcNow) => utcNow.AddDays(-RecoveryWindowDays);

    // Returns how many sessions, activities and quotes were removed.
    public async Task<int> PurgeAsync(CancellationToken cancellationToken = default)
    {
        var cutoff = Cutoff(time.GetUtcNow().UtcDateTime);

        var sessions = await db.WorkoutSessions.IgnoreQueryFilters()
            .Where(s => s.DeletedAt != null && s.DeletedAt < cutoff && s.DeletedAt != Forgotten)
            .ToListAsync(cancellationToken);
        var activities = await db.Activities.IgnoreQueryFilters()
            .Where(a => a.DeletedAt != null && a.DeletedAt < cutoff && a.DeletedAt != Forgotten)
            .ToListAsync(cancellationToken);
        var quotes = await db.Quotes.IgnoreQueryFilters()
            .Where(q => q.DeletedAt != null && q.DeletedAt < cutoff)
            .ToListAsync(cancellationToken);

        var count = sessions.Count + activities.Count + quotes.Count;
        if (count == 0) return 0;

        // WorkoutSession has no ExerciseNotes navigation, so the change
        // tracker can't cascade that table on its own — clear it explicitly
        // alongside Sets rather than leaving orphaned notes behind.
        var sessionIds = sessions.Select(s => s.Id).ToList();
        db.ExerciseSets.RemoveRange(await db.ExerciseSets
            .Where(s => sessionIds.Contains(s.WorkoutSessionId)).ToListAsync(cancellationToken));
        db.ExerciseNotes.RemoveRange(await db.ExerciseNotes
            .Where(n => sessionIds.Contains(n.WorkoutSessionId)).ToListAsync(cancellationToken));

        db.WorkoutSessions.RemoveRange(sessions);
        db.Activities.RemoveRange(activities);
        db.Quotes.RemoveRange(quotes);

        // The ids are unique, so the old rows go first; one transaction, or a crash
        // in between would forget the deletion.
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        db.WorkoutSessions.AddRange(sessions.Where(s => s.GarminActivityId != null)
            .Select(s => new WorkoutSession { Date = s.Date, GarminActivityId = s.GarminActivityId, DeletedAt = Forgotten }));
        db.Activities.AddRange(activities.Where(a => a.GarminActivityId != null)
            .Select(a => new Activity { Date = a.Date, Type = a.Type, Source = a.Source, GarminActivityId = a.GarminActivityId, DeletedAt = Forgotten }));
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return count;
    }
}
