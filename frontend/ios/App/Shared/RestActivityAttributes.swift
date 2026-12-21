import ActivityKit
import Foundation

/// One Live Activity per *workout*, not per rest period.
///
/// The activity starts when a session starts and lives until it is finished or
/// discarded, so there is always a card while a workout is open — Skip ends the
/// rest, not the activity. That means everything that changes as you move through
/// the session (exercise, set, rest countdown) has to live in ContentState;
/// Attributes hold only what is fixed for the whole workout.
struct RestActivityAttributes: ActivityAttributes, Equatable {

    struct ContentState: Codable, Hashable {
        /// nil when nothing is resting — the card stays up showing the next set.
        var endAt: Date?
        var totalSeconds: Int

        var exerciseName: String
        var targetReps: String
        /// Pre-filled weight for the set you are about to do, already formatted
        /// ("115 kg"). Empty for bodyweight work or a set with nothing carried
        /// over from last time.
        var targetWeight: String
        var nextSetNumber: Int
        var totalSets: Int
        /// Rest length for the set the card is describing, so the Tick button can
        /// start the next rest without waking the webview to ask.
        var restSeconds: Int
        /// Reps typed into the next set's row, when there are any. Distinct from
        /// `targetReps`, which is the programmed prescription and is often a
        /// range ("6-8") — this is the single number sitting in the input.
        var enteredReps: String = ""

        /// Whether ticking the set this card is pointed at should fire a rest at
        /// all. False for a non-last superset member: the app runs those straight
        /// into the next exercise with no rest, and only the group's last
        /// member's rest stands for the round (see `suppressesRest` in
        /// activeWorkout.js). Defaults true so a card synced by an older build
        /// still rests as normal.
        var isLastInSuperset: Bool = true

        /// How many of the exercise's `totalSets` rows are warmups. They come
        /// first, so `nextSetNumber <= warmupSets` means the next set is a
        /// warmup, and a working set's position is its number minus this. Counts
        /// stay overall so the card's own advance logic never needs to know.
        /// Optional so a card synced by an older build still decodes (nil = 0).
        var warmupSets: Int? = nil

        /// Non-empty once the session has nothing left to do — "Finisher?"
        /// until a finisher has been added, then "Finished". The app still
        /// counts nextSetNumber past totalSets here, so without this the card
        /// can only say the *exercise* is done, not the workout.
        var doneLabel: String = ""

        /// What this card becomes when its own last set of the exercise is
        /// ticked: the next exercise's first set. The card cannot look ahead into
        /// the workout (the webview is asleep when a button runs), so JS sends this
        /// alongside and `completeSet` swaps to it — otherwise the whole rest after
        /// an exercise reads "Last set done". Nil when nothing follows.
        var following: Following? = nil

        /// The exercise name the watch is given (the short one when set), so its
        /// press can be matched to this card and the server is sent the same
        /// name whoever schedules the rest. Optional for older cards.
        var watchName: String? = nil

        /// Whether the set this card is pointed at takes a breather between sides
        /// (per-side work), so the watch offers its breather button on it. Sent to
        /// the server with each rest and progress post, since the card is what
        /// native has to describe the set from when the webview is asleep. Nil on
        /// a card synced by an older build, which reads as no.
        var breather: Bool? = nil

        struct Following: Codable, Hashable {
            var exerciseName: String
            var targetReps: String
            var targetWeight: String
            var enteredReps: String
            var nextSetNumber: Int
            var totalSets: Int
            /// The rest that ticking *this* set starts — its own exercise's, not the
            /// one being left.
            var restSeconds: Int
            var isLastInSuperset: Bool
            /// Set instead of the fields above when nothing follows: the card
            /// becomes this ("Finisher?" / "Finished") rather than "Last set done".
            var doneLabel: String = ""
            var warmupSets: Int? = nil
            var watchName: String? = nil
            var breather: Bool? = nil
        }

        var nameOnWatch: String { watchName ?? exerciseName }

        /// Whether the set the watch names is the one this card is pointed at.
        func isSlot(exercise: String, set: Int, of total: Int) -> Bool {
            nameOnWatch == exercise && nextSetNumber == set && totalSets == total
        }

        var isResting: Bool { endAt != nil }
        var isWorkoutDone: Bool { !doneLabel.isEmpty }

        /// Start of the rest period, for the progress bar. Only meaningful while
        /// resting.
        var startAt: Date {
            guard let endAt else { return Date() }
            return endAt.addingTimeInterval(-Double(totalSeconds))
        }

        /// What the next set is loaded to, big enough to read at arm's length:
        /// "35 kg × 6". This replaces the "Go" that used to sit in the middle of
        /// the card once a rest finished — "Go" was a static label with nothing
        /// behind it, so pressing it (reasonably) did nothing, and the numbers you
        /// actually want at that moment were relegated to the small grey line.
        ///
        /// Prefers the reps typed into the row over the programmed target: if you
        /// have already corrected the set to 6, the card should say 6, not "6-8".
        /// Empty when there is nothing loaded (bodyweight, or a fresh exercise) —
        /// callers fall back to the countdown's resting position.
        var loadedSetLine: String {
            let reps = enteredReps.isEmpty ? targetReps : enteredReps
            let parts = [targetWeight, reps].filter { !$0.isEmpty }
            return parts.joined(separator: " × ")
        }

        /// "Next: set 3 of 5 · 115 kg × 6" ("Next: warmup 1 of 2 · …" for a
        /// warmup, with working sets counted apart from warmups), or a
        /// completion note once the last set is done — the app counts nextSetNumber past totalSets at that
        /// point, and "Next: set 6 of 5" is nonsense to read on a lock screen.
        var nextSetLine: String {
            if isWorkoutDone { return "All sets done" }
            guard nextSetNumber <= totalSets else { return "Last set done" }
            let warmups = warmupSets ?? 0
            var line = nextSetNumber <= warmups
                ? "Next: warmup \(nextSetNumber) of \(warmups)"
                : "Next: set \(nextSetNumber - warmups) of \(totalSets - warmups)"
            let detail = [targetWeight, targetReps.isEmpty ? "" : "\(targetReps) reps"]
                .filter { !$0.isEmpty }
                .joined(separator: " × ")
            if !detail.isEmpty { line += " · \(detail)" }
            return line
        }
    }

    /// Start of the whole workout, for the elapsed readout in the header. Counts
    /// up for as long as the session is open.
    var sessionStartedAt: Date

    /// Which session this is — "Day A" / "Lower", straight from the template.
    /// The header used to read a generic "Workout", which told you nothing you
    /// did not already know from the dumbbell glyph next to it. Empty for an
    /// ad-hoc session, which falls back to that generic label.
    var templateName: String = ""
    var templateSubtitle: String = ""

    /// Header label: the template's own name, with its subtitle when there is
    /// one. Falls back to "Workout" so a custom session still reads as something.
    ///
    /// `compact` drops the subtitle entirely rather than truncating it — for
    /// the Dynamic Island's expanded view, whose leading region shares the
    /// row with the camera cutout and the elapsed-time trailing region, so
    /// there's materially less width than the Lock Screen gets. A truncated
    /// "Gym 3 · Squat &..." reads as unfinished and clips against the card's
    /// corner curve at that length; "Gym 3" alone fits comfortably, and the
    /// exercise name right below it already carries the actual detail.
    func sessionLabel(compact: Bool = false) -> String {
        let parts = compact ? [templateName] : [templateName, templateSubtitle]
        let nonEmpty = parts.filter { !$0.isEmpty }
        return nonEmpty.isEmpty ? "Workout" : nonEmpty.joined(separator: " · ")
    }
}
