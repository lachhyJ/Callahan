using Callahan.Api.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace Callahan.Api.Data;

public class AppDbContext : DbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options)
    {
    }

    public DbSet<Exercise> Exercises => Set<Exercise>();
    public DbSet<WorkoutSession> WorkoutSessions => Set<WorkoutSession>();
    public DbSet<ExerciseSet> ExerciseSets => Set<ExerciseSet>();
    public DbSet<Activity> Activities => Set<Activity>();
    public DbSet<WorkoutTemplate> WorkoutTemplates => Set<WorkoutTemplate>();
    public DbSet<WorkoutTemplateExercise> WorkoutTemplateExercises => Set<WorkoutTemplateExercise>();
    public DbSet<ExerciseNote> ExerciseNotes => Set<ExerciseNote>();
    public DbSet<Finisher> Finishers => Set<Finisher>();
    public DbSet<PushSubscription> PushSubscriptions => Set<PushSubscription>();
    public DbSet<ExerciseMuscleTarget> ExerciseMuscleTargets => Set<ExerciseMuscleTarget>();
    public DbSet<ActivitySessionType> ActivitySessionTypes => Set<ActivitySessionType>();
    public DbSet<ActivitySessionTag> ActivitySessionTags => Set<ActivitySessionTag>();
    public DbSet<TaperCheckIn> TaperCheckIns => Set<TaperCheckIn>();
    public DbSet<TaperReminderLog> TaperReminderLogs => Set<TaperReminderLog>();
    public DbSet<MonthlyReport> MonthlyReports => Set<MonthlyReport>();
    public DbSet<DailyWellness> DailyWellness => Set<DailyWellness>();
    public DbSet<BodyWeight> BodyWeights => Set<BodyWeight>();
    public DbSet<ActivityLap> ActivityLaps => Set<ActivityLap>();
    public DbSet<ActivityTrack> ActivityTracks => Set<ActivityTrack>();
    public DbSet<WorkoutSessionHeartRate> WorkoutSessionHeartRates => Set<WorkoutSessionHeartRate>();
    public DbSet<Tournament> Tournaments => Set<Tournament>();
    public DbSet<WatchSession> WatchSessions => Set<WatchSession>();
    public DbSet<WatchBlock> WatchBlocks => Set<WatchBlock>();
    public DbSet<GameplayAnalysis> GameplayAnalyses => Set<GameplayAnalysis>();
    public DbSet<Season> Seasons => Set<Season>();
    public DbSet<UsageEvent> UsageEvents => Set<UsageEvent>();
    public DbSet<Routine> Routines => Set<Routine>();
    public DbSet<RoutineItem> RoutineItems => Set<RoutineItem>();
    public DbSet<RoutineCompletion> RoutineCompletions => Set<RoutineCompletion>();
    public DbSet<PlanSlot> PlanSlots => Set<PlanSlot>();
    public DbSet<PlanSlotWeek> PlanSlotWeeks => Set<PlanSlotWeek>();
    public DbSet<PlateCalcSetting> PlateCalcSettings => Set<PlateCalcSetting>();
    public DbSet<AppSetting> AppSettings => Set<AppSetting>();
    public DbSet<Quote> Quotes => Set<Quote>();
    public DbSet<PendingGarminStrengthActivity> PendingGarminStrengthActivities => Set<PendingGarminStrengthActivity>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<PlateCalcSetting>().HasKey(s => s.Key);
        modelBuilder.Entity<PlateCalcSetting>().Property(s => s.Key).HasMaxLength(100);
        modelBuilder.Entity<AppSetting>().HasKey(s => s.Key);
        modelBuilder.Entity<AppSetting>().Property(s => s.Key).HasMaxLength(100);

        // Every decimal is stored as REAL, not TEXT.
        //
        // EF's SQLite default maps decimal to TEXT to preserve exactness, which
        // gives the column TEXT affinity — so server-side comparisons are
        // lexicographic, not numeric. On real data `WeightKg > 9` matched 21
        // rows where `CAST(WeightKg AS REAL) > 9` matched 1211, because '10'
        // sorts before '9'. Nothing was wrong, because every comparison in the
        // app materialised first, but that is a rule a future query can break
        // silently.
        //
        // Applied across the model rather than per-property on purpose: a
        // decimal column added later inherits the fix instead of quietly
        // reintroducing the trap. Verified against a copy of the production
        // database — no stored value changes; weights are all .0/.25/.5/.75 and
        // exact in float64, and GPS distances round-trip to the same decimal.
        foreach (var property in modelBuilder.Model.GetEntityTypes()
                     .SelectMany(t => t.GetProperties())
                     .Where(p => p.ClrType == typeof(decimal) || p.ClrType == typeof(decimal?)))
        {
            property.SetProviderClrType(typeof(double));
        }

        // Every DateTime read back from the database is tagged Kind=Utc.
        //
        // SQLite has no native datetime type - EF Core's provider round-trips
        // a DateTime through a string, and on the way back out Kind is always
        // Unspecified regardless of what was written, even when the app wrote
        // a genuinely UTC value (every DateTime this app stores comes from
        // either JS's toISOString() or a Garmin GMT timestamp, both UTC).
        // System.Text.Json only emits a trailing "Z" for Kind=Utc, so a value
        // that round-tripped through the DB lost it - invisible everywhere
        // that only ever did duration arithmetic on these fields (subtraction
        // is Kind-agnostic), until the Garmin-strength review page tried to
        // display a raw wall-clock hour and showed the UTC digits as if they
        // were already local time. Same "fix it for the whole model, not one
        // property" reasoning as the decimal conversion above - a DateTime
        // column added later inherits this instead of quietly reintroducing
        // the same silent trap.
        //
        // The exception is a wall-clock field, named "...Local" (Garmin's
        // startTimeLocal): it has no zone, so it reads back Unspecified and
        // serializes without a "Z". Tagging it UTC made the browser add the
        // device's offset again, showing a 10:21 am session as 9:21 pm.
        var utcKind = new ValueConverter<DateTime, DateTime>(
            v => v,
            v => DateTime.SpecifyKind(v, DateTimeKind.Utc));
        var utcKindNullable = new ValueConverter<DateTime?, DateTime?>(
            v => v,
            v => v.HasValue ? DateTime.SpecifyKind(v.Value, DateTimeKind.Utc) : v);
        var wallClock = new ValueConverter<DateTime, DateTime>(
            v => v,
            v => DateTime.SpecifyKind(v, DateTimeKind.Unspecified));
        var wallClockNullable = new ValueConverter<DateTime?, DateTime?>(
            v => v,
            v => v.HasValue ? DateTime.SpecifyKind(v.Value, DateTimeKind.Unspecified) : v);
        foreach (var property in modelBuilder.Model.GetEntityTypes()
                     .SelectMany(t => t.GetProperties()))
        {
            var local = property.Name.EndsWith("Local", StringComparison.Ordinal);
            if (property.ClrType == typeof(DateTime)) property.SetValueConverter(local ? wallClock : utcKind);
            else if (property.ClrType == typeof(DateTime?)) property.SetValueConverter(local ? wallClockNullable : utcKindNullable);
        }

        // Soft delete: everywhere in the app queries through these DbSets (or
        // through a navigation/join to them) automatically excludes anything
        // pending its 7-day recovery window, with no per-query .Where() needed.
        // Listing/purging deleted rows explicitly opts out via IgnoreQueryFilters().
        modelBuilder.Entity<WorkoutSession>().HasQueryFilter(s => s.DeletedAt == null);
        modelBuilder.Entity<Activity>().HasQueryFilter(a => a.DeletedAt == null);
        modelBuilder.Entity<Quote>().HasQueryFilter(q => q.DeletedAt == null);

        modelBuilder.Entity<Activity>()
            .HasIndex(a => a.GarminActivityId)
            .IsUnique()
            .HasFilter("[GarminActivityId] IS NOT NULL");

        modelBuilder.Entity<WorkoutSession>()
            .HasIndex(s => s.GarminActivityId)
            .IsUnique()
            .HasFilter("[GarminActivityId] IS NOT NULL");

        modelBuilder.Entity<PendingGarminStrengthActivity>()
            .HasIndex(p => p.GarminActivityId)
            .IsUnique();

        modelBuilder.Entity<TaperCheckIn>()
            .HasIndex(c => new { c.TournamentId, c.Date })
            .IsUnique();

        modelBuilder.Entity<TaperReminderLog>()
            .HasIndex(r => new { r.TournamentId, r.Date })
            .IsUnique();

        modelBuilder.Entity<MonthlyReport>()
            .HasIndex(r => new { r.Year, r.Month })
            .IsUnique();

        modelBuilder.Entity<DailyWellness>()
            .HasIndex(w => w.Date)
            .IsUnique();

        modelBuilder.Entity<BodyWeight>()
            .HasIndex(w => w.Date)
            .IsUnique();

        modelBuilder.Entity<ActivityLap>()
            .HasIndex(l => new { l.ActivityId, l.LapIndex })
            .IsUnique();

        // Activity <-> ActivitySessionType many-to-many, as an explicit join so
        // it's queryable and the backfill migration can populate it directly.
        // Deleting an activity takes its tags; a session type can't be deleted
        // while any activity is tagged with it (Restrict) - same protection
        // PlanSlot already relies on.
        modelBuilder.Entity<ActivitySessionTag>()
            .HasKey(t => new { t.ActivityId, t.ActivitySessionTypeId });
        modelBuilder.Entity<ActivitySessionTag>()
            .HasOne(t => t.Activity).WithMany(a => a.SessionTags)
            .HasForeignKey(t => t.ActivityId).OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<ActivitySessionTag>()
            .HasOne(t => t.SessionType).WithMany()
            .HasForeignKey(t => t.ActivitySessionTypeId).OnDelete(DeleteBehavior.Restrict);

        // SetOrder is assigned server-side per exercise (see
        // WorkoutSessionsController.Create); this makes a duplicate within a
        // session's exercise a DB-level impossibility, not just a convention.
        modelBuilder.Entity<ExerciseSet>()
            .HasIndex(s => new { s.WorkoutSessionId, s.ExerciseId, s.SetOrder })
            .IsUnique();

        modelBuilder.Entity<ActivityTrack>()
            .HasIndex(t => t.ActivityId)
            .IsUnique();

        // One set of watch app data per activity, gone with the activity.
        modelBuilder.Entity<WatchSession>().HasIndex(w => w.ActivityId).IsUnique();
        modelBuilder.Entity<WatchSession>()
            .HasOne(w => w.Activity).WithOne()
            .HasForeignKey<WatchSession>(w => w.ActivityId)
            .OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<WatchSession>()
            .HasOne(w => w.SessionType).WithMany()
            .HasForeignKey(w => w.ActivitySessionTypeId)
            .OnDelete(DeleteBehavior.Restrict);
        modelBuilder.Entity<WatchSession>()
            .HasMany(w => w.Blocks).WithOne(b => b.WatchSession!)
            .HasForeignKey(b => b.WatchSessionId)
            .OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<GameplayAnalysis>().HasIndex(g => new { g.ActivityId, g.BlockStartSeconds }).IsUnique();
        modelBuilder.Entity<GameplayAnalysis>()
            .HasOne(g => g.Activity).WithMany()
            .HasForeignKey(g => g.ActivityId)
            .OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<Activity>()
            .HasOne(a => a.Track)
            .WithOne(t => t.Activity)
            .HasForeignKey<ActivityTrack>(t => t.ActivityId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<WorkoutSessionHeartRate>()
            .HasIndex(h => h.WorkoutSessionId)
            .IsUnique();
        modelBuilder.Entity<WorkoutSession>()
            .HasOne<WorkoutSessionHeartRate>()
            .WithOne(h => h.WorkoutSession)
            .HasForeignKey<WorkoutSessionHeartRate>(h => h.WorkoutSessionId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<Tournament>()
            .HasIndex(t => t.StartDate);
        // Taper check-ins and reminder logs ARE owned by the tournament, so
        // these cascade - the opposite of Activity below, which merely
        // references it. Deleting a tournament you tapered for should take the
        // taper's own records with it; there is nothing left for them to mean.
        modelBuilder.Entity<TaperCheckIn>()
            .HasOne(c => c.Tournament)
            .WithMany(t => t.TaperCheckIns)
            .HasForeignKey(c => c.TournamentId)
            .OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<TaperReminderLog>()
            .HasOne(r => r.Tournament)
            .WithMany()
            .HasForeignKey(r => r.TournamentId)
            .OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<Activity>()
            .HasOne(a => a.Tournament)
            .WithMany(t => t.Activities)
            .HasForeignKey(a => a.TournamentId)
            // Deleting a tournament detaches its games rather than deleting
            // them - a Tournament is a grouping label, not the owner of the
            // Activity rows it groups.
            .OnDelete(DeleteBehavior.SetNull);

        modelBuilder.Entity<Season>()
            .HasIndex(s => s.StartDate);
        // Season <-> Tournament: a season groups tournaments; deleting a season
        // just detaches them (same "grouping label" reasoning as Tournament
        // above).
        modelBuilder.Entity<Tournament>()
            .HasOne(t => t.Season)
            .WithMany(s => s.Tournaments)
            .HasForeignKey(t => t.SeasonId)
            .OnDelete(DeleteBehavior.SetNull);
        // Season.TargetTournament: the "Nationals" pointer. No inverse nav, and
        // deleting that tournament clears the pointer rather than the season.
        modelBuilder.Entity<Season>()
            .HasOne(s => s.TargetTournament)
            .WithMany()
            .HasForeignKey(s => s.TargetTournamentId)
            .OnDelete(DeleteBehavior.SetNull);

        // Default matches Exercise.PerSideDelaySeconds's initializer so a new
        // column backfills existing rows to 8 and the seed rows below need no
        // explicit UpdateData in the migration.
        modelBuilder.Entity<Exercise>()
            .Property(e => e.PerSideDelaySeconds)
            .HasDefaultValue(8);

        modelBuilder.Entity<Exercise>().HasData(
            new Exercise { Id = 1, Name = "Bench Press", Category = ExerciseCategory.Push },
            new Exercise { Id = 4, Name = "Deadlift", Category = ExerciseCategory.Pull },
            new Exercise { Id = 5, Name = "Pull-up", Category = ExerciseCategory.Pull, IsAssisted = true },
            new Exercise { Id = 6, Name = "Barbell Row", Category = ExerciseCategory.Pull },
            new Exercise { Id = 8, Name = "Leg Press", Category = ExerciseCategory.Legs },

            // Ultimate Athlete Training Program
            new Exercise { Id = 11, Name = "Trap Bar Deadlift", Category = ExerciseCategory.Pull },
            new Exercise { Id = 12, Name = "Bulgarian Split Squat (Barbell)", Category = ExerciseCategory.Legs },
            new Exercise { Id = 13, Name = "Single Leg Hamstring Curl", Category = ExerciseCategory.Legs },
            new Exercise { Id = 14, Name = "Incline DB Press", Category = ExerciseCategory.Push },
            new Exercise { Id = 15, Name = "Cable Row", Category = ExerciseCategory.Pull },
            new Exercise { Id = 16, Name = "DB Lateral Raise", Category = ExerciseCategory.Push },
            new Exercise { Id = 17, Name = "Cable Face Pull", Category = ExerciseCategory.Pull },
            new Exercise { Id = 18, Name = "Single Leg Standing Calf Raise", Category = ExerciseCategory.Legs },
            new Exercise { Id = 19, Name = "Barbell Squat", Category = ExerciseCategory.Legs },
            new Exercise { Id = 20, Name = "Single Leg RDL (DB)", Category = ExerciseCategory.Legs },
            new Exercise { Id = 21, Name = "Push Press", Category = ExerciseCategory.Push },
            new Exercise { Id = 22, Name = "Chin-Ups", Category = ExerciseCategory.Pull, IsAssisted = true },
            new Exercise { Id = 23, Name = "Pallof Press", Category = ExerciseCategory.Core },
            new Exercise { Id = 24, Name = "Box Jump", Category = ExerciseCategory.Legs },

            // Optional finishers
            new Exercise { Id = 25, Name = "Dead Bug", Category = ExerciseCategory.Core },
            new Exercise { Id = 26, Name = "Cable Woodchop", Category = ExerciseCategory.Core },
            new Exercise { Id = 27, Name = "Hanging Knee Raise", Category = ExerciseCategory.Core },
            new Exercise { Id = 28, Name = "Ab Wheel Rollout", Category = ExerciseCategory.Core },
            new Exercise { Id = 29, Name = "Cable Crunch", Category = ExerciseCategory.Core },
            new Exercise { Id = 30, Name = "Side Plank with Reach", Category = ExerciseCategory.Core }
        );

        modelBuilder.Entity<WorkoutTemplate>().HasData(
            new WorkoutTemplate { Id = 1, Name = "Day A", Subtitle = "Lower & Power", SortOrder = 1 },
            new WorkoutTemplate { Id = 2, Name = "Day B", Subtitle = "Upper", SortOrder = 2 },
            new WorkoutTemplate { Id = 3, Name = "Day C", Subtitle = "Full Body Athletic", SortOrder = 3 }
        );

        // Rest durations per the program's Rest Guidelines table:
        // Heavy compounds (deadlift/squat/split squat) 150s, Accessory work 90s,
        // Isolation/light/core 60s, Jumps & plyos 105s. Exercises the table didn't
        // name explicitly are judgment calls — adjustable in the UI regardless.
        modelBuilder.Entity<WorkoutTemplateExercise>().HasData(
            // Day A: Lower & Power
            new WorkoutTemplateExercise { Id = 1, WorkoutTemplateId = 1, ExerciseId = 11, ExerciseOrder = 1, TargetSets = 4, WarmupSets = 1, TargetReps = "5-6", RestSeconds = 150 },
            new WorkoutTemplateExercise { Id = 2, WorkoutTemplateId = 1, ExerciseId = 12, ExerciseOrder = 2, TargetSets = 3, TargetReps = "8/leg", RestSeconds = 150 },
            new WorkoutTemplateExercise { Id = 3, WorkoutTemplateId = 1, ExerciseId = 8, ExerciseOrder = 3, TargetSets = 3, TargetReps = "10-12", RestSeconds = 90 },
            new WorkoutTemplateExercise { Id = 4, WorkoutTemplateId = 1, ExerciseId = 13, ExerciseOrder = 4, TargetSets = 3, TargetReps = "8-10/leg", RestSeconds = 60 },

            // Day B: Upper
            new WorkoutTemplateExercise { Id = 5, WorkoutTemplateId = 2, ExerciseId = 14, ExerciseOrder = 1, TargetSets = 4, WarmupSets = 1, TargetReps = "8", RestSeconds = 90 },
            new WorkoutTemplateExercise { Id = 6, WorkoutTemplateId = 2, ExerciseId = 5, ExerciseOrder = 2, TargetSets = 4, TargetReps = "6-8", RestSeconds = 90 },
            new WorkoutTemplateExercise { Id = 7, WorkoutTemplateId = 2, ExerciseId = 15, ExerciseOrder = 3, TargetSets = 3, TargetReps = "10", RestSeconds = 90 },
            new WorkoutTemplateExercise { Id = 8, WorkoutTemplateId = 2, ExerciseId = 16, ExerciseOrder = 4, TargetSets = 3, TargetReps = "12", RestSeconds = 60 },
            new WorkoutTemplateExercise { Id = 9, WorkoutTemplateId = 2, ExerciseId = 17, ExerciseOrder = 5, TargetSets = 3, TargetReps = "15", RestSeconds = 60 },
            new WorkoutTemplateExercise { Id = 10, WorkoutTemplateId = 2, ExerciseId = 18, ExerciseOrder = 6, TargetSets = 3, TargetReps = "15-20/leg", RestSeconds = 60 },

            // Day C: Full Body Athletic
            new WorkoutTemplateExercise { Id = 11, WorkoutTemplateId = 3, ExerciseId = 19, ExerciseOrder = 1, TargetSets = 4, WarmupSets = 1, TargetReps = "6-8", RestSeconds = 150 },
            new WorkoutTemplateExercise { Id = 12, WorkoutTemplateId = 3, ExerciseId = 20, ExerciseOrder = 2, TargetSets = 3, TargetReps = "8/leg", RestSeconds = 90 },
            new WorkoutTemplateExercise { Id = 13, WorkoutTemplateId = 3, ExerciseId = 21, ExerciseOrder = 3, TargetSets = 3, TargetReps = "6", RestSeconds = 150 },
            new WorkoutTemplateExercise { Id = 14, WorkoutTemplateId = 3, ExerciseId = 22, ExerciseOrder = 4, TargetSets = 3, TargetReps = "AMRAP", RestSeconds = 90 },
            new WorkoutTemplateExercise { Id = 15, WorkoutTemplateId = 3, ExerciseId = 23, ExerciseOrder = 5, TargetSets = 3, TargetReps = "12/side", RestSeconds = 60 },
            new WorkoutTemplateExercise { Id = 16, WorkoutTemplateId = 3, ExerciseId = 24, ExerciseOrder = 6, TargetSets = 3, TargetReps = "5", RestSeconds = 105 }
        );

        // Session classification, shared by Running and Ultimate (an
        // ActivityType discriminator, not two parallel tables — see
        // docs/decisions.md for the storage conventions behind that). Running's
        // rows are the Ultimate Athlete Training Program's Run 1/2/3, in the
        // program's own priority order (Run 1 highest — most
        // frisbee-specific — if a week only fits two sessions). Ultimate's
        // rows are the kinds of session actually played.
        modelBuilder.Entity<ActivitySessionType>().HasData(
            new ActivitySessionType { Id = 1, Name = "High Speed Intervals", ActivityType = ActivityType.Running, SortOrder = 1, Family = SessionTypeFamily.Run, GarminName = "{city} - HS Intervals" },
            new ActivitySessionType { Id = 2, Name = "Speed & Acceleration", ActivityType = ActivityType.Running, SortOrder = 2, Family = SessionTypeFamily.Run, GarminName = "{city} - Speed" },
            new ActivitySessionType { Id = 3, Name = "Easy Aerobic Run", ActivityType = ActivityType.Running, SortOrder = 3, Family = SessionTypeFamily.Run, GarminName = "{city} - Easy Run" },
            new ActivitySessionType { Id = 4, Name = "Solo", ActivityType = ActivityType.Ultimate, SortOrder = 1, Family = SessionTypeFamily.Ultimate, GarminName = "Throws Solo", GarminExtraName = "Throws" },
            new ActivitySessionType { Id = 5, Name = "Throws", ActivityType = ActivityType.Ultimate, SortOrder = 2, Family = SessionTypeFamily.Ultimate, GarminName = "Throws" },
            new ActivitySessionType { Id = 6, Name = "Pod", ActivityType = ActivityType.Ultimate, SortOrder = 3, Family = SessionTypeFamily.Ultimate, GarminName = "Pod" },
            new ActivitySessionType { Id = 7, Name = "Club Training", ActivityType = ActivityType.Ultimate, SortOrder = 4, Family = SessionTypeFamily.Ultimate, GarminName = "{club} Training" },
            new ActivitySessionType { Id = 8, Name = "Game", ActivityType = ActivityType.Ultimate, SortOrder = 5, Family = SessionTypeFamily.Ultimate },

            // The current program's two field sessions. Added alongside the
            // originals rather than renaming them: "High Speed Intervals" has
            // real logged history and must keep meaning what it meant. ActivityType
            // stays Running (the running program and the weekly planner's Field
            // slot resolve through it); Family = Field is what makes them
            // selectable on an Ultimate activity too - which is how they're
            // mostly recorded now.
            new ActivitySessionType { Id = 9, Name = "Field 1", ActivityType = ActivityType.Running, SortOrder = 4, Family = SessionTypeFamily.Field, GarminName = "Field 1" },
            new ActivitySessionType { Id = 10, Name = "Field 2", ActivityType = ActivityType.Running, SortOrder = 5, Family = SessionTypeFamily.Field, GarminName = "Field 2" }
        );

        // One completion per routine per day. The API upserts against this
        // rather than letting a second tap create a duplicate row.
        modelBuilder.Entity<RoutineCompletion>()
            .HasIndex(rc => new { rc.RoutineId, rc.Date })
            .IsUnique();

        // Routine and RoutineItem are seeded content - these are brand-new
        // tables and HasData genuinely does describe what a fresh database
        // should hold, which is not true of Exercises or WorkoutTemplates any
        // more. RoutineCompletion is never seeded: it is entirely runtime-owned.
        modelBuilder.Entity<Routine>().HasData(
            new Routine
            {
                Id = 1,
                Name = "Ankle Circuit",
                Purpose = "Proprioceptive work for the ankle - the foundation of the program",
                Cadence = "Start of every session - gym, field, pod, club. At least 3 a week. Five minutes.",
                SortOrder = 1,
                Notes =
                    "This is not an accessory block. Three years of recurrence with no structural diagnosis; "
                    + "the working assumption is functional instability, which responds to proprioceptive and "
                    + "balance work. Highest value, lowest cost thing in the program.\n\n"
                    + "Where and how: the start of every session, at least 3 a week, usually 4-5. Barefoot where "
                    + "practical (shoes off on a gym mat, barefoot or socks on grass), but done in shoes beats "
                    + "skipped. Keep a band in your bag.\n\n"
                    + "Why 3 a week: the trial behind this (Hupperets 2009) used three sessions a week for eight "
                    + "weeks built into the warm-up, and recurrence fell by about 35%. Plausible for you, not "
                    + "promised. If it recurs after 3+ months of at least 3 ticked sessions a week, the "
                    + "functional-instability assumption is probably wrong, and imaging or a third opinion is "
                    + "worth pushing for.\n\n"
                    + "Progression ladder - move up when the current level feels easy, roughly every 2-3 weeks:\n"
                    + "- Eyes open, firm ground\n"
                    + "- Eyes closed, firm ground\n"
                    + "- Unstable surface (pillow, folded mat, or BOSU dome-side-up)\n"
                    + "- Unstable surface + ball toss against a wall\n"
                    + "- Single-leg hop and stick, multi-directional - firm ground matters more than surface wobble; you land on grass in cleats, not on a dome\n\n"
                    + "Keep the braces for games and pod sessions. Braces and neuromuscular work are "
                    + "complementary, not alternatives."
            });

        modelBuilder.Entity<RoutineItem>().HasData(
            // Ankle Circuit (program v4: the Y-reach moved in from Gym 3, the slow calf raise
            // is out - the calf raise lives in Gym A / Gym 1 now)
            new RoutineItem { Id = 1, RoutineId = 1, ItemOrder = 1, Name = "Single-leg balance, eyes open", Prescription = "45 secs/side", Cue = "Firm floor, soft knee, hips level, eyes on one fixed spot. If you touch down, put the foot back and carry on." },
            new RoutineItem { Id = 2, RoutineId = 1, ItemOrder = 2, Name = "Single-leg balance, eyes closed", Prescription = "30 secs/side", Cue = "Same stance, eyes shut, wall or bench within reach. Small constant wobbles at the ankle are the work, so stay loose. Your time to failure on each side is one of the program's tests." },
            new RoutineItem { Id = 3, RoutineId = 1, ItemOrder = 3, Name = "Single-leg balance + head turns", Prescription = "20 secs/side", Cue = "Eyes open. Turn your head slowly left and right while hips and standing knee stay still." },
            new RoutineItem { Id = 11, RoutineId = 1, ItemOrder = 4, Name = "Single-leg balance + reach (Y-pattern)", Prescription = "3 reaches/direction/side", Cue = "Tap the free foot as far as you can reach forward, then behind and across the standing leg, then behind and out to the side, back to the start each time. Light tap, no weight on it." },
            new RoutineItem { Id = 4, RoutineId = 1, ItemOrder = 5, Name = "Banded ankle eversion", Prescription = "15/side", Cue = "Seated, band round the forefoot anchored on the inside of that foot. Turn the sole outward against the band, moving only at the ankle; about 2 secs back." },
            new RoutineItem { Id = 5, RoutineId = 1, ItemOrder = 6, Name = "Tibialis raises", Prescription = "20", Cue = "Back to a wall, feet about a foot and a half out, heels down. Pull the toes up toward the shins as high as they go; lower under control." });

        // One deviation row per slot per week.
        modelBuilder.Entity<PlanSlotWeek>()
            .HasIndex(w => new { w.PlanSlotId, w.WeekStart })
            .IsUnique();

        // Deleting a template, session type or routine should never be possible
        // while a plan slot points at it - the slot would silently stop matching
        // anything and read as permanently missed.
        modelBuilder.Entity<PlanSlot>()
            .HasOne(p => p.WorkoutTemplate).WithMany()
            .HasForeignKey(p => p.WorkoutTemplateId).OnDelete(DeleteBehavior.Restrict);
        modelBuilder.Entity<PlanSlot>()
            .HasOne(p => p.ActivitySessionType).WithMany()
            .HasForeignKey(p => p.ActivitySessionTypeId).OnDelete(DeleteBehavior.Restrict);
        modelBuilder.Entity<PlanSlot>()
            .HasOne(p => p.Routine).WithMany()
            .HasForeignKey(p => p.RoutineId).OnDelete(DeleteBehavior.Restrict);

        // PlanSlot rows are NOT seeded here, deliberately. They point at the
        // Gym 1/2/3 templates, which live in the program-v3 migration rather
        // than in this seed block. EnsureCreated applies HasData only, so
        // seeding slots here references templates that do not exist on a
        // freshly-created database and fails the entire seed - which is exactly
        // what it did, taking six unrelated test classes down with it. The
        // slots are inserted by the AddWeeklyPlanner migration instead, next to
        // the templates they depend on.

        modelBuilder.Entity<Finisher>().HasData(
            new Finisher { Id = 1, ExerciseId = 25, SortOrder = 1, TargetSets = 3, TargetReps = "8/side", RestSeconds = 60 },
            new Finisher { Id = 2, ExerciseId = 26, SortOrder = 2, TargetSets = 3, TargetReps = "12/side", RestSeconds = 60 },
            new Finisher { Id = 3, ExerciseId = 27, SortOrder = 3, TargetSets = 3, TargetReps = "12", RestSeconds = 60 },
            new Finisher { Id = 4, ExerciseId = 28, SortOrder = 4, TargetSets = 3, TargetReps = "8-10", RestSeconds = 60 },
            new Finisher { Id = 5, ExerciseId = 29, SortOrder = 5, TargetSets = 3, TargetReps = "15", RestSeconds = 60 },
            new Finisher { Id = 6, ExerciseId = 30, SortOrder = 6, TargetSets = 3, TargetReps = "30 secs/side", RestSeconds = 60 }
        );
    }
}
