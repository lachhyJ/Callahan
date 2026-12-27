using Callahan.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Services;

// Permanently removes soft-deleted sessions, activities and quotes once their
// recovery window has passed. SoftDeletePurgeService runs it daily, so an
// expired row can outlive its window by up to a day: anything that lists or
// restores deleted rows has to apply Cutoff itself.
public class SoftDeletePurger(AppDbContext db, TimeProvider time)
{
    public const int RecoveryWindowDays = 7;

    // Rows deleted before this are gone as far as the user is concerned.
    public static DateTime Cutoff(DateTime utcNow) => utcNow.AddDays(-RecoveryWindowDays);

    // Returns how many sessions, activities and quotes were removed.
    public async Task<int> PurgeAsync(CancellationToken cancellationToken = default)
    {
        var cutoff = Cutoff(time.GetUtcNow().UtcDateTime);

        var sessions = await db.WorkoutSessions.IgnoreQueryFilters()
            .Where(s => s.DeletedAt != null && s.DeletedAt < cutoff)
            .ToListAsync(cancellationToken);
        var activities = await db.Activities.IgnoreQueryFilters()
            .Where(a => a.DeletedAt != null && a.DeletedAt < cutoff)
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
        await db.SaveChangesAsync(cancellationToken);
        return count;
    }
}
