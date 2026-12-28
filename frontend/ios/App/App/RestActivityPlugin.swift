import ActivityKit
import Capacitor
import Foundation
import UIKit

/// Bridges the web app's rest timer to a Live Activity.
///
/// `sync` is deliberately idempotent — start-or-update — because the JS side
/// calls it from the same effect that mirrors the timer into localStorage. That
/// effect declares current state on every change and does not track transitions,
/// so the native side is what decides whether this is a start or an update.
///
/// An activity is only replaced (ended and restarted) when the *attributes*
/// change, i.e. you have moved on to a different exercise or set. A ± adjust
/// moves `endAt` in the content state and the system re-renders the countdown
/// on its own; we never tick it.
@objc(RestActivityPlugin)
public class RestActivityPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "RestActivityPlugin"
    public let jsName = "RestActivity"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "sync", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "end", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ackCompletions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setServerTimer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setBreatherSeconds", returnType: CAPPluginReturnPromise)
    ]

    private var currentActivity: Any?
    private var currentEndAt: Date?
    /// The previous sync's work. Each sync runs after the one before it, so two
    /// calls in quick succession (a keystroke's sync, then the rest ending)
    /// can't land in the wrong order and leave the store or the card showing
    /// the earlier state. Plugin methods arrive on Capacitor's serial bridge
    /// queue, so reading and replacing this is itself ordered.
    private var lastSync: Task<Void, Never>?
    private var watchFollower: Task<Void, Never>?

    /// Picks up +-15s and skip made on the watch. Runs for the life of the app
    /// and does nothing unless a rest is counting down. The rest audio session
    /// keeps the process alive during a rest, so this carries on while locked.
    private func followWatch() {
        watchFollower = Task { [weak self] in
            while !Task.isCancelled {
                // Faster near the end, where a late +15s would miss the beep.
                let left = await RestTimerStore.shared.endAt?.timeIntervalSinceNow ?? 0
                try? await Task.sleep(nanoseconds: left > 0 && left < 6 ? 700_000_000 : 2_000_000_000)
                if await RestTimerStore.shared.followWatch() {
                    let endAt = await RestTimerStore.shared.endAt
                    self?.currentEndAt = endAt
                    self?.notifyListeners("restChanged", data: [:])
                }
            }
        }
    }

    /// The one instance, made at launch so it listens even when iOS relaunches
    /// the app in the background for the watch, with no webview. The bridge
    /// registers this same object later.
    static let shared = RestActivityPlugin()
    private var listening = false

    override public func load() {
        startListening()
    }

    func startListening() {
        guard !listening else { return }
        listening = true
        followWatch()
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleWatchChangedRest(_:)),
            name: .callahanWatchChangedRest,
            object: nil
        )

        // The activity's lifetime is the workout's, and JS owns both ends of that.
        // All this does is tidy the countdown when a rest expired while the app
        // was suspended, before JS gets a chance to re-sync.
        //
        // Do NOT try to retire a finished rest by ending the activity on
        // willResignActive with dismissalPolicy .after(endAt): measured on iOS
        // 26.5, that dismisses immediately rather than at the date, so the card
        // vanishes from both the Dynamic Island and the Lock Screen the instant
        // you leave the app — removing the feature exactly when it is useful.
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleBecomeActive),
            name: UIApplication.didBecomeActiveNotification,
            object: nil
        )

        // RestAudioPlugin's beep is armed on the audio hardware clock, which
        // survives backgrounding — its finish delegate is the one place that
        // has actually confirmed, on the wall clock, that a rest is over, even
        // while the phone is locked. Retiring the countdown here (rather than
        // only on didBecomeActive) is what makes the card's next-set display
        // update without needing the phone to be woken first.
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleBeepFinished),
            name: .callahanRestBeepFinished,
            object: nil
        )

        // A timed hold ended while the webview was suspended and RestAudioPlugin
        // started its rest; put that countdown on the card.
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleHoldRestStarted(_:)),
            name: .callahanHoldRestStarted,
            object: nil
        )
    }

    /// An expired rest zeroes the countdown; it does not retire the card, which
    /// belongs to the workout and stands until the session is finished or
    /// discarded. JS re-syncs on resume anyway — this just avoids showing a dead
    /// countdown in the gap before it does.
    @objc private func handleBecomeActive() {
        retireExpiredRest()
    }

    /// The audio beep genuinely finishing is authoritative — it does not need
    /// the `currentEndAt <= Date()` guard `retireExpiredRest` otherwise applies
    /// for the didBecomeActive path (where currentEndAt could be for a rest
    /// that has not actually ended yet, e.g. the app being reopened mid-rest).
    @objc private func handleBeepFinished() {
        diary("beepFinished received (currentEndAt=\(currentEndAt.map { String($0.timeIntervalSince1970) } ?? "nil"))")
        currentEndAt = nil
        // The audio session has just been let go, and with the screen locked that
        // was all that kept this process running. Without a task of its own the
        // card update could be lost to suspension, leaving the card at 0:00
        // (seen 2026-12-08; the cause is inferred from the diary's timings).
        var task = UIBackgroundTaskIdentifier.invalid
        task = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(task) }
        Task { @MainActor in
            defer { UIApplication.shared.endBackgroundTask(task) }
            await retireCountdown(reason: "beepFinished")
            try? await Task.sleep(nanoseconds: 3_000_000_000)
            let shown = Activity<RestActivityAttributes>.activities.first?.content.state.endAt
            diary("3s after beep the card reads \(shown == nil ? "no countdown" : "STILL a countdown")")
        }
    }

    @objc private func handleWatchChangedRest(_ note: Notification) {
        let tellJS = note.userInfo?["tellJS"] as? Bool ?? true
        Task {
            currentEndAt = await RestTimerStore.shared.endAt
            if tellJS { notifyListeners("restChanged", data: [:]) }
        }
    }

    @objc private func handleHoldRestStarted(_ note: Notification) {
        guard let endAt = note.userInfo?["endAt"] as? Date,
              let total = note.userInfo?["totalSeconds"] as? Int else { return }
        currentEndAt = endAt
        Task {
            await lastSync?.value
            await RestTimerStore.shared.set(endAt: endAt, totalSeconds: total)
            if var state = await RestTimerStore.shared.card {
                state.endAt = endAt
                state.totalSeconds = total
                await RestTimerStore.shared.saveCard(state)
                await RestTimerStore.shared.showCard("plugin")
            }
            diary(String(format: "holdRestStarted: card counting down to %.0fs from now", endAt.timeIntervalSinceNow))
        }
    }

    private func retireExpiredRest() {
        let pending = lastSync
        Task {
            // Behind any sync in flight, which may be starting a new rest.
            await pending?.value
            // The store, not currentEndAt: -15s, +15s and skip on the lock screen
            // change the rest without coming through here.
            guard let endAt = await RestTimerStore.shared.endAt, endAt <= Date() else { return }
            currentEndAt = nil
            await retireCountdown(reason: "becomeActive")
        }
    }

    /// Zeroes the Live Activity's countdown so the card falls back to showing
    /// what is loaded for the next set instead of a dead or negative timer.
    /// Leaves `targetWeight`/`targetReps`/`enteredReps` untouched — they
    /// already describe the set this rest was for, which is the same set the
    /// card should now be prompting, so nothing else needs to change.
    private func retireCountdown(reason: String) async {
        // Behind any sync already in flight. Unordered, a JS sync that started
        // first could land its (older) content after this retirement and put the
        // countdown back.
        await lastSync?.value
        await RestTimerStore.shared.clear()
        guard let activity = Activity<RestActivityAttributes>.activities.first,
              var state = await RestTimerStore.shared.card else {
            diary("retireCountdown(\(reason)): no card, nothing to update")
            return
        }
        guard state.endAt != nil else {
            diary("retireCountdown(\(reason)): endAt already nil, skipped")
            return
        }
        state.endAt = nil
        state.totalSeconds = 0
        await RestTimerStore.shared.saveCard(state)
        await RestTimerStore.shared.showCard("retire")
        diary("retireCountdown(\(reason)): updated, activityState=\(activity.activityState)")
    }

    /// Writes into RestAudioPlugin's diary (see that type's Diary section) —
    /// this plugin has no diagnostics UI of its own, and duplicating the
    /// storage would split one investigation across two panels.
    private func diary(_ message: String) {
        NotificationCenter.default.post(
            name: .callahanDiaryEvent, object: nil, userInfo: [CallahanDiary.messageKey: message]
        )
    }

    /// What the native side currently believes about the rest timer.
    ///
    /// While the app is backgrounded the Live Activity's buttons are the only way
    /// to change the timer, and they cannot reach the webview's localStorage — so
    /// JS asks for this on resume and adopts it.
    @objc func getState(_ call: CAPPluginCall) {
        Task {
            let endAt = await RestTimerStore.shared.endAt
            let total = await RestTimerStore.shared.totalSeconds
            let pending = await RestTimerStore.shared.pendingCompletions
            let pendingTimes = await RestTimerStore.shared.pendingCompletionTimes
            // Set only when a card button's own server call succeeded, so JS can
            // adopt it instead of scheduling a duplicate.
            let serverTimerId = await RestTimerStore.shared.serverTimerId ?? ""
            if let endAt {
                call.resolve([
                    "active": true,
                    "endAt": endAt.timeIntervalSince1970 * 1000,
                    "totalSeconds": total,
                    "pendingCompletions": pending,
                    "pendingCompletionTimes": pendingTimes,
                    "serverTimerId": serverTimerId
                ])
            } else {
                call.resolve([
                    "active": false,
                    "pendingCompletions": pending,
                    "pendingCompletionTimes": pendingTimes,
                    "serverTimerId": serverTimerId
                ])
            }
        }
    }

    /// JS has folded `count` card-ticked sets into its own state. Subtracting
    /// rather than zeroing means a press that lands while the app is waking is
    /// not swallowed by the acknowledgement of the ones before it.
    /// JS reports the server-side timer it just scheduled, so a card button can
    /// cancel it when it replaces the rest.
    @objc func setServerTimer(_ call: CAPPluginCall) {
        let id = call.getString("timerId")
        Task {
            await RestTimerStore.shared.setServerTimerId(id)
            call.resolve()
        }
    }

    /// The length of the watch's breather, as chosen on the phone (JS keeps it in
    /// localStorage, which this side cannot read).
    @objc func setBreatherSeconds(_ call: CAPPluginCall) {
        let seconds = call.getInt("seconds") ?? 0
        Task {
            await RestTimerStore.shared.setBreatherSeconds(seconds)
            call.resolve()
        }
    }

    @objc func ackCompletions(_ call: CAPPluginCall) {
        let count = call.getInt("count") ?? 0
        Task {
            await RestTimerStore.shared.acknowledgeCompletions(count)
            call.resolve()
        }
    }

    private static func parseFollowing(_ o: JSObject) -> RestActivityAttributes.ContentState.Following? {
        if let done = o["doneLabel"] as? String, !done.isEmpty {
            return .init(exerciseName: "", targetReps: "", targetWeight: "", enteredReps: "",
                         nextSetNumber: 1, totalSets: 1, restSeconds: 0, isLastInSuperset: true,
                         doneLabel: done)
        }
        guard let name = o["exerciseName"] as? String else { return nil }
        return .init(
            exerciseName: name,
            targetReps: o["targetReps"] as? String ?? "",
            targetWeight: o["targetWeight"] as? String ?? "",
            enteredReps: o["enteredReps"] as? String ?? "",
            nextSetNumber: o["nextSetNumber"] as? Int ?? 1,
            totalSets: o["totalSets"] as? Int ?? 1,
            restSeconds: o["restSeconds"] as? Int ?? 0,
            isLastInSuperset: o["isLastInSuperset"] as? Bool ?? true,
            warmupSets: o["warmupSets"] as? Int,
            watchName: o["watchName"] as? String,
            breather: o["breather"] as? Bool
        )
    }

    @objc func sync(_ call: CAPPluginCall) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            // The user can switch Live Activities off per-app in Settings. Not an
            // error: the push notification still covers the alert.
            call.resolve(["started": false, "reason": "disabled"])
            return
        }
        // endAt is optional now: the activity belongs to the workout, so it
        // stays up between sets with the countdown zeroed rather than being torn
        // down and rebuilt every time you finish resting.
        // A rest that has already ended is no rest. A webview resuming from a
        // locked phone still holds the expired timer for a moment and syncs it
        // before clearing it; pushed as-is, the card came back from the beep's
        // "next set" readout to a "0:00" countdown with -15s/+15s/Skip and sat
        // there (reported 2026-12-01). Treat it as no rest, which is what the
        // beep finishing already told the card.
        let requestedEndAt = call.getDouble("endAt").map { Date(timeIntervalSince1970: $0 / 1000) }
        let endAt = requestedEndAt.flatMap { $0 > Date() ? $0 : nil }
        if let requestedEndAt, endAt == nil {
            diary(String(format: "sync: endAt already %.1fs past, treating as no rest", -requestedEndAt.timeIntervalSinceNow))
        }
        let totalSeconds = endAt == nil ? 0 : (call.getInt("totalSeconds") ?? 0)

        let sessionStartedAtMs = call.getDouble("sessionStartedAt") ?? Date().timeIntervalSince1970 * 1000
        let attributes = RestActivityAttributes(
            sessionStartedAt: Date(timeIntervalSince1970: sessionStartedAtMs / 1000),
            templateName: call.getString("templateName") ?? "",
            templateSubtitle: call.getString("templateSubtitle") ?? ""
        )
        let state = RestActivityAttributes.ContentState(
            endAt: endAt,
            totalSeconds: totalSeconds,
            exerciseName: call.getString("exerciseName") ?? "Workout",
            targetReps: call.getString("targetReps") ?? "",
            targetWeight: call.getString("targetWeight") ?? "",
            nextSetNumber: call.getInt("nextSetNumber") ?? 1,
            totalSets: call.getInt("totalSets") ?? 1,
            restSeconds: call.getInt("restSeconds") ?? 0,
            enteredReps: call.getString("enteredReps") ?? "",
            isLastInSuperset: call.getBool("isLastInSuperset") ?? true,
            warmupSets: call.getInt("warmupSets"),
            doneLabel: call.getString("doneLabel") ?? "",
            following: (call.getObject("following")).flatMap(Self.parseFollowing),
            watchName: call.getString("watchName"),
            breather: call.getBool("breather")
        )
        let upcoming = (call.getArray("upcoming") ?? []).compactMap { ($0 as? JSObject).flatMap(Self.parseFollowing) }
        self.currentEndAt = endAt
        let serverBase = call.getString("serverBase") ?? ""
        let authToken = call.getString("authToken") ?? ""
        let previous = lastSync
        lastSync = Task {
            await previous?.value
            if !serverBase.isEmpty, !authToken.isEmpty {
                await RestTimerStore.shared.setServer(base: serverBase, token: authToken)
            }
            await RestTimerStore.shared.setUpcoming(upcoming)
            await RestTimerStore.shared.saveCard(state)
            if let endAt {
                await RestTimerStore.shared.set(endAt: endAt, totalSeconds: totalSeconds)
            } else {
                await RestTimerStore.shared.clear()
                await RestTimerStore.shared.setServerTimerId(nil)
            }

            // Exactly one activity, always.
            //
            // currentActivity is in-memory, so it is empty after every app
            // relaunch — but ActivityKit keeps the activity itself alive across
            // relaunches, which is the whole point of it. Trusting currentActivity
            // alone therefore starts a second card per restart. Ask the system
            // what actually exists instead, adopt it if it still describes this
            // set, and end anything left over.
            let live = Activity<RestActivityAttributes>.activities
            let adopted = live.first { $0.attributes == attributes }
            for stray in live where stray.id != adopted?.id {
                await stray.end(nil, dismissalPolicy: .immediate)
            }

            if let existing = adopted {
                // Adopting rather than recreating keeps the original card, so the
                // progress bar and elapsed readout do not restart on relaunch.
                await existing.update(ActivityContent(state: state, staleDate: endAt))
                await RestTimerStore.shared.logCard("web sync", sent: state, readBack: existing.content.state)
                self.currentActivity = existing
                call.resolve(["started": true, "updated": true])
                return
            }

            do {
                let activity = try Activity.request(
                    attributes: attributes,
                    content: ActivityContent(state: state, staleDate: endAt),
                    pushType: nil
                )
                self.currentActivity = activity
                call.resolve(["started": true, "updated": false])
            } catch {
                call.reject("could not start Live Activity: \(error.localizedDescription)")
            }
        }
    }

    @objc func end(_ call: CAPPluginCall) {
        // Behind any sync in flight, which would otherwise put the card back up.
        let previous = lastSync
        lastSync = Task {
            await previous?.value
            // standDown, not clear: this is the workout ending, so the armed beep
            // has to be told to stand down too rather than being left to sound
            // after the session is already saved.
            await RestTimerStore.shared.standDown(reason: "RestActivityPlugin.end (workout ended)")
            if let existing = self.currentActivity as? Activity<RestActivityAttributes> {
                await existing.end(nil, dismissalPolicy: .immediate)
                self.currentActivity = nil
                self.currentEndAt = nil
            }
            // Also clear anything left over from a previous launch — a crash or a
            // force-quit mid-rest would otherwise strand an activity on the lock
            // screen with a countdown nothing is going to finish.
            for activity in Activity<RestActivityAttributes>.activities {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
            call.resolve()
        }
    }
}
