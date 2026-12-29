import AVFoundation
import Capacitor
import Foundation
import UIKit
import UserNotifications

/// The rest-timer beep, natively.
///
/// This is the reason the Capacitor wrap exists. On the web there is no session
/// that is both audible through the hardware silent switch and polite to the
/// user's music: `playback` plays on silent but interrupts music and iOS will not
/// resume it, while the mixing/ducking sessions are themselves silenced by the
/// switch. AVAudioSession can do both at once — `.playback` for the silent
/// switch, `.mixWithOthers` + `.duckOthers` so music dips for the beep and comes
/// straight back instead of stopping.
///
/// Backgrounded audio needs more than a session: iOS suspends the app, and a
/// suspended app cannot start a sound. `UIBackgroundModes: audio` plus an
/// AVAudioPlayer armed with `play(atTime:)` covers it — the player counts down on
/// the audio hardware clock, which keeps the app alive to reach the beep and does
/// not depend on a timer that a suspended process would never fire.
///
/// ## Why the audio clock needs a wall-clock guard
///
/// `play(atTime:)` counts on `deviceCurrentTime`, which only advances while the
/// audio hardware is running and whose zero point is whenever the hardware last
/// started. Re-arming mid-rest therefore reads a baseline that may have just
/// moved — `player?.stop()` can idle the hardware between the read and the arm —
/// and the beep lands early by however long the hardware had been up. Measured in
/// a real workout: beeps 3s and 8s early, and one rest that beeped twice.
///
/// ## Why the app has to keep playing something
///
/// `UIBackgroundModes: audio` does not mean "this app may run in the background".
/// It means "do not suspend this app *while it is playing audio*". iOS decides
/// that at the moment the app leaves the foreground: already playing, and it keeps
/// running; merely holding an armed `play(atTime:)` player, and it is suspended
/// like anything else.
///
/// Suspended, the audio hardware still honours the scheduled start — which is why
/// the beep lands on time — but no code in this process runs. So the ducking,
/// which is a `Timer`, did not fire until something else woke the app. Measured on
/// device 2026-09-05: ducking arriving several seconds late, or not until the app
/// was opened, identically whether the phone was locked or idle on the home
/// screen. The header above reasoned correctly that a suspended process's timers
/// do not fire, and then left the duck timer sitting next to the beep relying on
/// exactly that.
///
/// The fix is to make the premise true: a silent track loops for the length of the
/// rest, starting while the app is still foregrounded, so the app is genuinely
/// playing audio when the screen locks and is never suspended to begin with. The
/// duck timer then fires on time because there is a run loop to fire it. It also
/// keeps the audio hardware running end to end, which removes the moving
/// `deviceCurrentTime` baseline described below.
///
/// Two defences, because the audio clock is the only clock that survives
/// suspension and so cannot simply be replaced with a wall-clock timer:
///   • `schedule` is idempotent — re-arming for an `endAt` we are already armed
///     for is a no-op, so ordinary UI churn cannot disturb a running countdown;
///   • the finish delegate checks the wall clock, and a beep that arrives more
///     than a second early is discarded and re-armed for the remainder rather
///     than being taken at face value.
@objc(RestAudioPlugin)
public class RestAudioPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "RestAudioPlugin"
    public let jsName = "RestAudio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "prepare", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "schedule", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "beepNow", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scheduleHold", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelHold", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "diagnostics", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "logDiary", returnType: CAPPluginReturnPromise)
    ]

    // MARK: - Diary
    //
    // Temporary instrumentation, added 2026-09-05 after two fixes shipped on
    // reasoning alone and the symptom stayed intermittent — the same backgrounded
    // rest ducked correctly once and not the next time. Guessing again would cost
    // another workout per attempt, and the whole question reduces to one bit: did
    // the duck timer fire while backgrounded? If it did, the app was alive and the
    // fault is in the session; if it did not, the keep-alive is not holding the
    // process and the fault is there. Nothing observable from outside the device
    // distinguishes those, so record it instead.
    //
    // Written to UserDefaults so it survives the app being backgrounded and read
    // back on the workout screen. Remove once the behaviour is settled.
    private let diaryKey = "callahan.rest.diary"

    private func record(_ event: String) {
        let stamp = Self.diaryClock.string(from: Date())
        let state: String
        switch UIApplication.shared.applicationState {
        case .active: state = "fg"
        case .inactive: state = "inactive"
        case .background: state = "bg"
        @unknown default: state = "?"
        }
        var diary = UserDefaults.standard.stringArray(forKey: diaryKey) ?? []
        diary.append("\(stamp) [\(state)] \(event)")
        // A whole workout's worth. The failure this is chasing is intermittent
        // across a session — "wrong more than half the time over a workout" — so
        // the log has to survive a workout, not one rest, or every bad rest has
        // scrolled off by the time the diagnostics panel is opened. Card and watch
        // times are logged too, several lines per press.
        if diary.count > 2000 { diary.removeFirst(diary.count - 2000) }
        UserDefaults.standard.set(diary, forKey: diaryKey)
    }

    private static let diaryClock: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "HH:mm:ss.SSS"
        return f
    }()

    /// Lets JS write into this same diary, tagged `[js]` so its lines are
    /// distinguishable from the native-side `record()` calls when reading the
    /// diary back. Added 2026-09-21 alongside the `playImmediately` caller
    /// tagging — the duplicate-beep report needed `reconcile()`/`schedule()`
    /// decisions correlated against the native beep timeline, and there was no
    /// way to see what JS was doing in the same window.
    @objc func logDiary(_ call: CAPPluginCall) {
        guard let message = call.getString("message") else {
            call.resolve()
            return
        }
        record("[js] \(message)")
        call.resolve()
    }

    @objc func diagnostics(_ call: CAPPluginCall) {
        let diary = UserDefaults.standard.stringArray(forKey: diaryKey) ?? []
        if call.getBool("clear") == true {
            UserDefaults.standard.removeObject(forKey: diaryKey)
        }
        call.resolve([
            "diary": diary,
            "keepAlivePlaying": keepAlive?.isPlaying ?? false,
            "sessionActive": sessionActive,
            "armedEndAt": armedEndAt.map { $0.timeIntervalSince1970 * 1000 } as Any
        ])
    }

    /// Fired alongside the beep — see `activate(ducking:)`, the one place both
    /// the scheduled and the immediate beep paths funnel through right before
    /// sounding.
    private let completionHaptic = UINotificationFeedbackGenerator()

    private var player: AVAudioPlayer?
    /// Loops for the duration of the rest so the app is never suspended — see the
    /// background-audio discussion on the type. Silent, so it is inaudible to the
    /// user and mixes with whatever they are listening to.
    private var keepAlive: AVAudioPlayer?
    private var sessionActive = false
    private var duckTimer: Timer?
    /// Backstop for the ducking window. Ducking is normally lifted by the player
    /// finishing, which means any path where the beep does not arrive — it was
    /// cancelled, the player failed to load, the session was torn down from
    /// under it — used to leave the user's music held down indefinitely. Seen in
    /// a real workout: ducking came on late and stayed on for the rest of the
    /// session. Nothing legitimately needs it for more than a beep's length.
    private var duckWatchdog: Timer?
    /// Periodic diary entry while the keep-alive is running, so an early beep
    /// can be pinned to roughly when the clock went wrong instead of only
    /// showing up as a discrepancy at arm-vs-finish, minutes apart.
    private var heartbeatTimer: Timer?
    private var heartbeatWallStart: Date?
    private var heartbeatDeviceStart: TimeInterval?
    /// Frequent enough to bracket a drift event within a rest; infrequent
    /// enough that a whole workout's heartbeats don't crowd the beep/duck
    /// lines out of the 400-line diary buffer.
    private static let heartbeatInterval: TimeInterval = 20.0

    /// True once the armed beep has actually started making sound, as opposed to
    /// merely being scheduled.
    ///
    /// `isPlaying` alone cannot tell the two apart — a player armed with
    /// `play(atTime:)` reports playing from the moment it is armed, minutes before
    /// it makes any noise. `currentTime` is the discriminator: it stays at 0 until
    /// the scheduled start actually arrives.
    private var beepIsSounding: Bool {
        guard let p = player else { return false }
        return p.isPlaying && p.currentTime > 0
    }

    /// Wall-clock time the armed beep is meant to sound. The audio clock is what
    /// actually fires it; this is what we check that firing against.
    private var armedEndAt: Date?
    /// Audio-hardware-clock (`deviceCurrentTime`) time the armed beep is
    /// scheduled to sound at. The duck monitor polls against this, not against
    /// a wall-clock delay — see `scheduleDuck` for why.
    private var armedAudioEnd: TimeInterval?
    /// Beeps of a running timed hold still to be armed, soonest first. The hold
    /// countdown lives in the webview, which iOS suspends when the phone locks, so
    /// JS hands every beep over up front (`scheduleHold`) and the finish delegate
    /// arms the next one itself — it keeps running because the keep-alive does.
    private var holdQueue: [Date] = []
    /// The current `player` is a hold beep (armed or sounding), not a rest's.
    private var holdOwnsPlayer = false
    /// The current `player` is an immediate `beepNow` tone.
    private var immediateInFlight = false
    /// A rest that was armed while a hold or immediate beep was still pending or
    /// sounding. Arming it then stopped the pending tone or reconfigured the
    /// session under the sounding one — the "beep cut off at the end of a hold"
    /// report (2026-12-01). It is armed as soon as that beep finishes; `endAt` is
    /// absolute, so waiting ~1s costs the rest nothing.
    private var deferredRestEnd: Date?
    /// The rest that follows the running hold, and when the hold's last beep is
    /// due. With the phone locked the webview cannot start it, so native does at
    /// that beep; JS later anchors its own copy to the same end time.
    private var holdRestSeconds: Int?
    private var holdFinalAt: Date?
    /// Kept so a re-arm can reissue the local notification unchanged.
    private var armedTitle = "Rest over"
    private var armedBody = "Next set."

    /// Quiet enough not to startle in a gym, loud enough over ducked music.
    private static let beepVolume: Float = 0.55
    /// How long before the beep to start ducking. Long enough for the dip to be
    /// under way when the sound lands, short enough not to be a silence.
    private static let duckLeadSeconds: TimeInterval = 0.35
    /// How early a beep may land before we treat it as the audio clock having
    /// slipped rather than as the rest genuinely being over.
    private static let earlyToleranceSeconds: TimeInterval = 1.0
    /// Longest ducking may ever stay on, measured from when it is switched on.
    /// Comfortably longer than the beep plus its lead-in, far shorter than a
    /// rest period — so a missed un-duck costs a second of quiet music, not a
    /// whole set of it.
    private static let duckMaxSeconds: TimeInterval = 3.0
    /// How far past its end time a schedule can arrive and still be worth
    /// sounding. Beyond this it is JS reconciling a rest that already beeped
    /// while backgrounded, not a rest coming due.
    private static let staleScheduleSeconds: TimeInterval = 2.0
    private static let staleCancelToleranceMs: Double = 1000
    private static let notificationID = "callahan.rest.over"

    /// The one instance, made at launch so the beep can be armed even when iOS
    /// relaunches the app in the background for the watch, with no webview. The
    /// bridge registers this same object later.
    static let shared = RestAudioPlugin()
    private var listening = false

    override public func load() {
        startListening()
    }

    func startListening() {
        guard !listening else { return }
        listening = true
        // The Live Activity's buttons mutate the timer in this same process while
        // the webview is suspended, so they cannot tell JS to re-arm the beep.
        // RestTimerStore posts this instead; without it a ±15s from the lock
        // screen moved the countdown and left the beep on the old schedule.
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleRestTimerChanged(_:)),
            name: .callahanRestTimerChanged,
            object: nil
        )

        // A call, a Siri request or an alarm deactivates our session and stops
        // both players. Nothing re-arms on its own, so without this the rest that
        // was interrupted simply never beeps — and the keep-alive is gone too, so
        // the app is suspended again and even the ducking would not recover.
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleInterruption(_:)),
            name: AVAudioSession.interruptionNotification,
            object: nil
        )

        // Marks the foreground boundary in the diary, so "this happened when I
        // opened the app" stops being an inference from timestamps.
        NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in
            self?.record("--- app became active ---")
        }

        // Unplugging headphones / AirPods going away pauses playback. Same
        // recovery: whatever is left of the rest gets re-armed on the new route.
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleRouteChange(_:)),
            name: AVAudioSession.routeChangeNotification,
            object: nil
        )

        // mediaserverd can restart on its own — no user action, nothing that
        // looks like an interruption or a route change — and Apple's docs say
        // every AVAudioSession property and every existing AVAudioPlayer is
        // invalid afterwards. Neither `interruptionNotification` nor
        // `routeChangeNotification` fires for this, which is exactly the gap
        // in the diary for the early-beep cases: `keepAlive.isPlaying` kept
        // reading true and `deviceCurrentTime` kept advancing, both sourced
        // from objects the OS had already thrown away underneath us. This is
        // the one remaining notification that would explain a beep firing
        // early against its own scheduled device time with no other event
        // logged around it.
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleMediaServicesReset(_:)),
            name: AVAudioSession.mediaServicesWereResetNotification,
            object: nil
        )

        // Lets other plugins (RestActivityPlugin, for its countdown-retiring
        // path) write into this same diary without duplicating the storage —
        // see the Diary section above for what it's for.
        NotificationCenter.default.addObserver(
            forName: .callahanDiaryEvent, object: nil, queue: .main
        ) { [weak self] note in
            guard let message = note.userInfo?[CallahanDiary.messageKey] as? String else { return }
            self?.record(message)
        }
    }

    /// Re-arm whatever is left of the rest after the audio stack was taken away.
    private func recoverArmedRest() {
        guard let target = armedEndAt else { return }
        if target.timeIntervalSinceNow > 0.25 {
            arm(for: target)
        } else {
            // The rest ended while we were interrupted — better late than never;
            // the local notification will already have landed on time.
            playImmediately(caller: "recoverArmedRest")
        }
    }

    @objc private func handleInterruption(_ note: Notification) {
        guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        switch type {
        case .began:
            record("interruption began")
            // The session is already gone; just stop tracking it as active so the
            // recovery below reactivates rather than assuming it is still up.
            sessionActive = false
        case .ended:
            record("interruption ended (armed=\(armedEndAt != nil))")
            DispatchQueue.main.async { self.recoverArmedRest() }
        @unknown default:
            break
        }
    }

    /// The old `player`/`keepAlive` instances and the session's category/mode
    /// are all dead the moment this fires — per Apple's docs, reactivating
    /// or calling into them is undefined, not just stale. Drop everything and
    /// rebuild from `armedEndAt`, the same recovery path an interruption
    /// takes, rather than trying to salvage anything already in memory.
    @objc private func handleMediaServicesReset(_ note: Notification) {
        record("mediaServicesWereReset")
        player = nil
        keepAlive = nil
        sessionActive = false
        cancelTimers()
        stopHeartbeat()
        DispatchQueue.main.async { self.recoverArmedRest() }
    }

    @objc private func handleRouteChange(_ note: Notification) {
        guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
              let reason = AVAudioSession.RouteChangeReason(rawValue: raw) else { return }
        // Logged unconditionally (not just on oldDeviceUnavailable) so a mid-rest
        // AirPods reconnect/renegotiation shows up in the diary even when it
        // doesn't trigger recovery — needed to tell whether a route event lines
        // up with an audio-clock drift event.
        record("route change (reason=\(reason.rawValue))")
        guard reason == .oldDeviceUnavailable else { return }
        DispatchQueue.main.async { self.recoverArmedRest() }
    }

    @objc private func handleRestTimerChanged(_ note: Notification) {
        let endAt = note.userInfo?[RestTimerChange.endAtKey] as? Date
        let reason = note.userInfo?[RestTimerChange.reasonKey] as? String ?? "unknown"
        DispatchQueue.main.async {
            guard let endAt else {
                self.standDown(reason: "handleRestTimerChanged (\(reason))")
                return
            }
            self.arm(for: endAt)
        }
    }

    // MARK: - Session

    /// The session has to be *active* for the whole rest — that is what arms the
    /// audio clock and keeps the app alive to reach the beep while backgrounded.
    /// But `.duckOthers` on an active session ducks from the moment it is
    /// activated, which held the user's music down for the entire rest period.
    /// So ducking is not part of the resting category; it is switched on for a
    /// fraction of a second around the beep and switched straight back off.
    private func configureSession(ducking: Bool) throws {
        try AVAudioSession.sharedInstance().setCategory(
            .playback,
            mode: .default,
            options: ducking ? [.mixWithOthers, .duckOthers] : [.mixWithOthers]
        )
    }

    /// Note the unconditional `setActive(true)`.
    ///
    /// `.duckOthers` is applied when a session is *activated*, not when the
    /// category carrying it is set. This used to skip activation whenever the
    /// session was already up — which, for the whole length of a rest, it always
    /// is — so `configureSession(ducking: true)` set the option and nothing ever
    /// re-evaluated it. The music never dipped.
    ///
    /// What made it look like a timing bug: re-entering the app makes iOS
    /// reactivate the session, at which point the long-pending `.duckOthers`
    /// finally takes effect. So the duck appeared to "fire late", or to fire on
    /// opening the app, when in truth it had never fired at all and app
    /// activation was the only thing re-applying it. Confirmed on device
    /// 2026-09-05: idle in the *foreground*, where the timer definitely runs,
    /// there was no ducking whatsoever.
    ///
    /// Reactivating an already-active session is legal and is what re-asserts the
    /// interruption to other apps. It is also safe while our own players are
    /// running — the keep-alive is silent, so any glitch is inaudible.
    private func activate(ducking: Bool) {
        record("activate(ducking: \(ducking))")
        do {
            try configureSession(ducking: ducking)
            try AVAudioSession.sharedInstance().setActive(true)
            sessionActive = true
            if ducking {
                armDuckWatchdog()
                // Same process that keeps the beep alive through a locked/
                // backgrounded rest (the keep-alive player) is what lets this
                // reach the Taptic Engine here too — there's no separate
                // background-safe haptic API to reach for instead.
                completionHaptic.notificationOccurred(.success)
                record("audio at duck: \(audioState())")
            }
        } catch {
            CAPLog.print("RestAudio: could not activate session — \(error.localizedDescription)")
            record("activate FAILED (ducking: \(ducking)): \(error.localizedDescription)")
        }
    }

    /// Where a tone would be heard and how loud. A beep that "finished
    /// successfully" says nothing about either.
    private func audioState() -> String {
        let session = AVAudioSession.sharedInstance()
        let outputs = session.currentRoute.outputs
            .map { "\($0.portType.rawValue) '\($0.portName)'" }
            .joined(separator: " + ")
        return String(format: "out=%@, volume=%.2f, otherAudio=%@",
                      outputs.isEmpty ? "none" : outputs,
                      session.outputVolume,
                      session.isOtherAudioPlaying ? "y" : "n")
    }

    /// Every timer in this file has to be created on the main run loop.
    ///
    /// `Timer.scheduledTimer` adds to the *current* thread's run loop. Capacitor
    /// dispatches plugin methods on a background queue, so `schedule()` -> `arm()`
    /// -> `scheduleDuck()` was creating the duck timer on a GCD worker thread —
    /// whose run loop is never run. It could not fire, in any app state, ever.
    ///
    /// This is what the diary caught on 2026-09-05: no "duck timer fired" line at
    /// all, while "beep finished" was tagged [bg] with the keep-alive still
    /// playing. The app was demonstrably alive and running delegate callbacks in
    /// the background; the timer just did not exist on any run loop that runs.
    ///
    /// It also explains the intermittency that made this look like a suspension
    /// problem. `handleRestTimerChanged` — the Live Activity's ±15s / Set done
    /// path — already hops to main, so a rest touched from the lock screen armed
    /// its timer on the main run loop and ducked correctly, while the same rest
    /// left alone did not.
    private func onMain(_ work: @escaping () -> Void) {
        if Thread.isMainThread { work() } else { DispatchQueue.main.async(execute: work) }
    }

    /// Invalidating a Timer must happen on the run loop it was added to, which for
    /// all of these is main — same reason as the scheduling above.
    private func cancelTimers() {
        onMain { [weak self] in
            self?.duckTimer?.invalidate()
            self?.duckTimer = nil
            self?.duckWatchdog?.invalidate()
            self?.duckWatchdog = nil
        }
    }

    /// Ducking is a momentary thing around a beep. If it is still on well after
    /// the beep should have come and gone, something did not run — lift it
    /// anyway rather than leaving the music down.
    private func armDuckWatchdog() {
        onMain { [weak self] in
            guard let self else { return }
            self.duckWatchdog?.invalidate()
            self.duckWatchdog = Timer.scheduledTimer(withTimeInterval: Self.duckMaxSeconds,
                                                     repeats: false) { [weak self] _ in
                self?.stopDucking()
            }
        }
    }

    /// How often the duck monitor re-checks the audio clock. Short enough that
    /// worst-case slop is negligible against a beep's length, long enough not to
    /// matter for battery/CPU over a rest.
    private static let duckPollInterval: TimeInterval = 0.25

    /// Opens the ducking window just before the armed beep.
    ///
    /// This used to be a single `Timer` scheduled `seconds - duckLeadSeconds`
    /// wall-clock-seconds in advance — which races the beep on a different
    /// clock. The beep fires on `deviceCurrentTime` (the audio hardware clock);
    /// a `Timer` counts down on the wall clock. Over a long backgrounded rest
    /// those two clocks can drift apart by several seconds — measured in a real
    /// workout: a beep finished 7.9s early on the audio clock with no duck-timer
    /// log at all beforehand, meaning it played over the music undocked. The
    /// existing early-tolerance re-arm in the finish delegate catches the
    /// *firing time* being wrong after the fact, but by then the unducked beep
    /// has already been heard.
    ///
    /// Fix: don't predict the duck time once, far ahead, on the wrong clock.
    /// Poll `deviceCurrentTime` itself — the same clock the beep is scheduled
    /// against — on a short repeating timer, and duck the moment the audio
    /// clock says we're inside the lead window. Whatever the audio clock is
    /// actually doing, this tracks it instead of guessing it in advance.
    private func scheduleDuck() {
        onMain { [weak self] in
            guard let self else { return }
            self.duckTimer?.invalidate()
            self.duckTimer = Timer.scheduledTimer(withTimeInterval: Self.duckPollInterval, repeats: true) { [weak self] timer in
                guard let self, let p = self.player, let audioEnd = self.armedAudioEnd else {
                    timer.invalidate()
                    return
                }
                guard audioEnd - p.deviceCurrentTime <= Self.duckLeadSeconds else { return }
                timer.invalidate()
                self.duckTimer = nil
                // THE decisive line. If this appears at roughly endAt-0.35 the
                // audio and wall clocks agree; a large deviation confirms they
                // had drifted apart and the poll caught it instead of a
                // pre-scheduled wall-clock Timer missing it.
                let late = self.armedEndAt.map { Date().timeIntervalSince($0.addingTimeInterval(-Self.duckLeadSeconds)) } ?? 0
                self.record(String(format: "duck timer fired (%+.2fs vs target)", late))
                self.activate(ducking: true)
            }
        }
    }

    /// `.notifyOthersOnDeactivation` is what tells whatever was playing that the
    /// interruption is over, so it un-ducks promptly rather than waiting for iOS
    /// to notice.
    private func deactivate() {
        cancelTimers()
        guard sessionActive else {
            record("deactivate (no-op, already inactive)")
            return
        }
        record("deactivate")
        sessionActive = false
        try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    }

    /// Drop ducking but keep the session up, for the gap between one beep and
    /// the next rest — the music comes back without tearing down the session.
    private func stopDucking() {
        record("stopDucking (sessionActive=\(sessionActive))")
        cancelTimers()
        try? configureSession(ducking: false)
        // Same reason as activate(): dropping the option only takes effect on
        // activation. Without this the duck would persist until the session is
        // torn down at the end of the rest.
        if sessionActive {
            try? AVAudioSession.sharedInstance().setActive(true)
        }
    }

    /// Start the silent loop, if it is not already running.
    ///
    /// Must happen while the app can still run — i.e. at arm time, not at some
    /// scheduled point later. Once iOS has suspended the process, a player
    /// starting on the audio clock does not bring it back; the decision not to
    /// suspend is made on the way out of the foreground, based on whether audio is
    /// playing *then*.
    private func startKeepAlive() {
        guard keepAlive == nil || keepAlive?.isPlaying != true else { return }
        guard let url = Bundle.main.url(forResource: "silence", withExtension: "m4a") else {
            // Not fatal: the beep is armed on the audio clock and still sounds on
            // time. Only the ducking degrades back to firing late.
            CAPLog.print("RestAudio: silence.m4a missing — ducking may fire late in the background")
            return
        }
        guard let p = try? AVAudioPlayer(contentsOf: url) else { return }
        p.numberOfLoops = -1
        p.volume = 1.0   // the file itself is silent; volume is not the mechanism
        p.prepareToPlay()
        let started = p.play()
        keepAlive = p
        record("keepAlive start -> \(started)")
        heartbeatWallStart = Date()
        heartbeatDeviceStart = p.deviceCurrentTime
        startHeartbeat()
    }

    private func stopKeepAlive() {
        keepAlive?.stop()
        keepAlive = nil
        stopHeartbeat()
    }

    private func startHeartbeat() {
        onMain { [weak self] in
            guard let self else { return }
            self.heartbeatTimer?.invalidate()
            self.heartbeatTimer = Timer.scheduledTimer(withTimeInterval: Self.heartbeatInterval,
                                                       repeats: true) { [weak self] _ in
                self?.logHeartbeat()
            }
        }
    }

    /// Wall-clock-vs-device-clock drift, measured against the keep-alive's own
    /// baseline rather than the beep's — so it is available for the whole rest,
    /// not just at arm and finish, and can bracket exactly when a drift event
    /// happened rather than only that one happened somewhere in the interval.
    private func logHeartbeat() {
        guard let k = keepAlive, let wallStart = heartbeatWallStart, let devStart = heartbeatDeviceStart else { return }
        let wallElapsed = Date().timeIntervalSince(wallStart)
        let devElapsed = k.deviceCurrentTime - devStart
        record(String(format: "heartbeat (keepAlive.isPlaying=%@, wall=%.1fs, dev=%.1fs, drift=%+.2fs)",
                      k.isPlaying ? "y" : "n", wallElapsed, devElapsed, devElapsed - wallElapsed))
    }

    /// The timer is invalidated on main for the same reason as cancelTimers: it
    /// lives on the main run loop, and this is reachable from JS `cancel` on the
    /// bridge queue. The baselines are cleared right here, synchronously, as
    /// before — they're set synchronously by the next keep-alive, and a
    /// deferred clear could land after that and wipe the new ones.
    private func stopHeartbeat() {
        heartbeatWallStart = nil
        heartbeatDeviceStart = nil
        // Only the timer running now: if a new keep-alive's heartbeat is
        // scheduled on main before this block runs, it must survive.
        let stale = heartbeatTimer
        onMain { [weak self] in
            stale?.invalidate()
            if self?.heartbeatTimer === stale { self?.heartbeatTimer = nil }
        }
    }

    private func loadPlayer() -> AVAudioPlayer? {
        guard let url = Bundle.main.url(forResource: "beep", withExtension: "m4a") else {
            CAPLog.print("RestAudio: beep.m4a missing from the app bundle")
            return nil
        }
        return try? AVAudioPlayer(contentsOf: url)
    }

    // MARK: - API

    /// JS calls prepare on every set tick (twice, from two call sites). Only the
    /// first successful one does anything: re-requesting notification permission
    /// and re-setting the session category each time was redundant, and could
    /// land inside a beep's duck window. activate() sets the category itself
    /// before any play, so nothing depends on prepare having run recently.
    private var prepared = false

    @objc func prepare(_ call: CAPPluginCall) {
        if prepared {
            call.resolve(["ready": true])
            return
        }
        record("prepare")
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
        do {
            try configureSession(ducking: false)
            prepared = true
            call.resolve(["ready": true])
        } catch {
            call.resolve(["ready": false, "reason": error.localizedDescription])
        }
    }

    /// A local notification fires on the device's own clock, so it lands on the
    /// second. The server push it replaces had to be scheduled, handed to APNs
    /// and delivered over the network, which is where the few seconds of lateness
    /// came from — and it needed a working connection besides.
    private func scheduleLocalNotification(inSeconds seconds: TimeInterval,
                                           title: String,
                                           body: String) {
        let centre = UNUserNotificationCenter.current()
        centre.removePendingNotificationRequests(withIdentifiers: [Self.notificationID])

        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        // The beep comes from the audio session, which is audible through the
        // silent switch; a notification sound would be silenced by it anyway.
        content.sound = nil
        content.interruptionLevel = .timeSensitive

        let request = UNNotificationRequest(
            identifier: Self.notificationID,
            content: content,
            trigger: UNTimeIntervalNotificationTrigger(timeInterval: seconds, repeats: false)
        )
        centre.add(request)
    }

    private func cancelLocalNotification() {
        UNUserNotificationCenter.current()
            .removePendingNotificationRequests(withIdentifiers: [Self.notificationID])
    }

    /// Arms the beep for `endAt`. Uses the audio clock rather than a Timer so it
    /// survives the app being backgrounded — a suspended process's timers do not
    /// fire, but an armed audio player keeps the app alive and sounds on time.
    @discardableResult
    private func arm(for endAt: Date, hold: Bool = false) -> Bool {
        if !hold, player != nil, holdOwnsPlayer || immediateInFlight {
            deferredRestEnd = endAt
            record(String(format: "deferred rest arm (+%.1fs) until the %@ beep finishes",
                          endAt.timeIntervalSinceNow, holdOwnsPlayer ? "hold" : "immediate"))
            return true
        }
        if !hold { deferredRestEnd = nil }

        let overdue = -endAt.timeIntervalSinceNow
        guard endAt.timeIntervalSinceNow > 0.25 else {
            // Too close to arm reliably — sound it, but only if it has just come
            // due. The JS-side reconcile race that revives a stale native endAt
            // into a fresh schedule (see ActiveWorkoutPage.jsx's reconcile) is
            // now guarded at the source, but this is a second line of defence
            // for any other path that hands arm() a schedule that is actually
            // long past — sounding a beep and ducking for a rest that finished
            // and was already handled minutes ago.
            if overdue > Self.staleScheduleSeconds {
                record(String(format: "ignored stale schedule (%.1fs past)", overdue))
                standDown(reason: "arm/staleSchedule")
            } else {
                playImmediately(caller: "arm/tooCloseToArm")
            }
            return false
        }

        // Ordering here is the whole fix for beeps landing early.
        //
        // `deviceCurrentTime` only advances while the audio hardware is running,
        // and its zero point is wherever the hardware last started. The previous
        // version stopped the outgoing player *first*, which can idle the
        // hardware, then activated the session and read the baseline — so the
        // baseline had moved between the stop and the read, and the beep landed
        // early by however long the hardware had been up. Measured at 3s and 8s
        // early in a real workout, and once as a double beep.
        //
        // So: bring the session and the new player up while the old one is still
        // holding the hardware open, read the baseline and the wall clock
        // together at the last possible moment, arm, and only then stop the
        // outgoing player. The hardware never idles across the re-arm, so the
        // clock the arm is expressed in cannot shift under it.
        let previous = player
        activate(ducking: false)
        // Before anything else that matters: this is what stops the app being
        // suspended the moment the screen locks, and therefore what lets the duck
        // timer below fire at all.
        startKeepAlive()
        guard let p = loadPlayer() else { return false }
        p.volume = Self.beepVolume
        p.delegate = self
        p.prepareToPlay()

        // `deviceCurrentTime` is documented as shared hardware-clock time across
        // every player on the session, but a just-instantiated `AVAudioPlayer`
        // doesn't necessarily finish syncing to that clock the instant
        // `prepareToPlay()` returns — the 2026-09-15 diary caught beeps landing
        // early by an amount that scaled with the arm length (~5-7% short, on a
        // fully-foregrounded run with zero heartbeat drift the whole time), which
        // points at `p`'s own baseline reading low rather than at any real clock
        // drift. `keepAlive` has been running the whole rest and is the clock the
        // heartbeat already proves is trustworthy, so prefer its baseline; fall
        // back to `p`'s own if for some reason it isn't up yet.
        let baselineSource = keepAlive?.isPlaying == true ? keepAlive : p
        let baseline = baselineSource?.deviceCurrentTime ?? p.deviceCurrentTime
        let seconds = endAt.timeIntervalSinceNow
        guard seconds > 0.05 else {
            previous?.stop()
            playImmediately(caller: "arm/baselineTooLate")
            return false
        }

        player = p
        holdOwnsPlayer = hold
        immediateInFlight = false
        armedEndAt = endAt
        armedAudioEnd = baseline + seconds
        let ok = p.play(atTime: baseline + seconds)
        if !ok { record("play(atTime:) returned false, this beep will not sound") }
        // `base` is the audio-hardware clock (`deviceCurrentTime`) the beep is
        // scheduled against; pair it with `dev` in the finish record. If the
        // hardware was cold at this read the value comes back low and then races
        // forward once it spins up, firing the beep early — (dev_finish - base)
        // materially larger than `seconds` is that drift, quantified. The whole
        // point of the keep-alive is to keep this clock running so `base` is
        // stable; `keepAlive=NOT PLAYING` here means it is not, and every arm is
        // a cold arm.
        record(String(format: "armed beep for +%.1fs @ base=%.3f (src=%@, keepAlive=%@)",
                      seconds, baseline,
                      baselineSource === keepAlive ? "keepAlive" : "beepPlayer",
                      keepAlive?.isPlaying == true ? "playing" : "NOT PLAYING"))
        // Same rule as standDown: never cut a tone that is already audible. A
        // superseded player is left to finish on its own; the delegate ignores it
        // because it is no longer `self.player`. This is the -15s case — each
        // press re-arms, and adjust() pins endAt to now+1s once you run it down,
        // so presses start landing while the beep is sounding.
        if previous?.isPlaying != true || previous?.currentTime == 0 {
            previous?.stop()
        }
        scheduleDuck()
        if hold {
            // The notification is the rest's "Rest over" banner; a hold beep has no
            // banner, and a stale one for a rest this replaced must not fire.
            cancelLocalNotification()
        } else {
            scheduleLocalNotification(inSeconds: seconds, title: armedTitle, body: armedBody)
        }
        return ok
    }

    @objc func schedule(_ call: CAPPluginCall) {
        guard let endAtMs = call.getDouble("endAt") else {
            call.reject("endAt is required")
            return
        }
        let endAt = Date(timeIntervalSince1970: endAtMs / 1000)
        let previousTitle = armedTitle
        let previousBody = armedBody
        armedTitle = call.getString("title") ?? "Rest over"
        armedBody = call.getString("body") ?? "Next set."

        // Idempotent: the JS effect that calls this re-runs on state that has
        // nothing to do with the timer, and a re-arm is not free — see the clock
        // discussion on the type.
        let alreadyArmed = armedEndAt.map {
            player != nil && abs($0.timeIntervalSince(endAt)) < Self.earlyToleranceSeconds
        } ?? false
        if alreadyArmed {
            // The beep stands, but the pending banner carries its own copy of
            // the text: an edit mid-rest can change which set is due.
            if let armed = armedEndAt, !holdOwnsPlayer, armed.timeIntervalSinceNow > 0,
               armedTitle != previousTitle || armedBody != previousBody {
                scheduleLocalNotification(inSeconds: armed.timeIntervalSinceNow,
                                          title: armedTitle, body: armedBody)
                record(String(format: "rest-over banner rescheduled with new text (+%.1fs): %@",
                              armed.timeIntervalSinceNow, armedBody))
            }
            call.resolve(["scheduled": true, "unchanged": true])
            return
        }

        let ok = arm(for: endAt)
        call.resolve(["scheduled": ok, "inSeconds": endAt.timeIntervalSinceNow])
    }

    /// Stop waiting for the beep. Does not cut one that is already sounding.
    ///
    /// Every teardown path calls this — JS cancelling on resume, the rest being
    /// skipped or cleared, the workout ending — and they can all land in the
    /// ~300ms while the beep is audible. Stopping the player then chops the tone
    /// in half, which is what "half of the alert noise" and "half of half of one
    /// tone" were: not a synthesis or encoding problem, just teardown arriving
    /// mid-sound. Deactivating the session would cut it just as effectively, so
    /// that has to wait too.
    ///
    /// Letting a beep you no longer strictly need finish is a third of a second;
    /// a truncated one sounds broken.
    private func standDown(reason: String) {
        // A rest being torn down must not take a running hold's beeps with it: the
        // webview resuming after a locked hold cancels its own long-expired rest
        // on the way in, which would otherwise stop the hold's pending tone and
        // leave the rest of the hold silent. Only `cancelHold` clears a hold.
        if (holdOwnsPlayer || !holdQueue.isEmpty), !reason.hasPrefix("cancelHold") {
            record("standDown ignored — a hold's beeps are running (caller=\(reason))")
            deferredRestEnd = nil
            return
        }
        record("standDown (beepSounding=\(beepIsSounding), caller=\(reason))")
        cancelLocalNotification()
        armedEndAt = nil
        armedAudioEnd = nil
        cancelTimers()
        guard !beepIsSounding else {
            // The delegate finishes the teardown when the tone ends.
            return
        }
        player?.stop()
        player = nil
        stopKeepAlive()
        deactivate()
    }

    /// `endAt` (ms) is the rest the caller means to cancel. A webview waking from
    /// suspension cancels the *previous* rest it still remembers, which would
    /// otherwise stand down a newer one native armed meanwhile (Live Activity
    /// "Set done"): seen 2026-10-02 as a fresh 120s rest killed 1.2s after it
    /// started. Native holding a rest that ends later than the cancel's means a
    /// newer rest exists, so the cancel is stale. Earlier is not stale: that is a
    /// card -15s that JS has not caught up with yet. No `endAt` cancels outright.
    @objc func cancel(_ call: CAPPluginCall) {
        let caller = call.getString("caller") ?? "?"
        if let cancelMs = call.getDouble("endAt"), let armed = armedEndAt,
           armed.timeIntervalSince1970 * 1000 > cancelMs + Self.staleCancelToleranceMs {
            record(String(format: "ignored stale cancel (JS: %@, for endAt=%.0f, armed=%.0f)",
                          caller, cancelMs, armed.timeIntervalSince1970 * 1000))
            call.resolve()
            return
        }
        standDown(reason: "cancel (JS: \(caller))")
        call.resolve()
    }

    /// Arms every beep of a timed hold. `beeps` are absolute ms timestamps, in any
    /// order — they are sorted here. See `holdQueue` for why native owns them
    /// rather than the countdown effect.
    @objc func scheduleHold(_ call: CAPPluginCall) {
        let times = (call.getArray("beeps") ?? [])
            .compactMap { ($0 as? NSNumber)?.doubleValue }
            .map { Date(timeIntervalSince1970: $0 / 1000) }
            .filter { $0.timeIntervalSinceNow > -Self.staleScheduleSeconds }
            .sorted()
        let restSeconds = call.getInt("restSeconds").flatMap { $0 > 0 ? $0 : nil }
        record("scheduleHold (\(times.count) beeps, rest=\(restSeconds.map(String.init) ?? "none"))")
        holdQueue = times
        holdRestSeconds = restSeconds
        holdFinalAt = times.last
        deferredRestEnd = nil
        armNextHoldBeep()
        call.resolve(["scheduled": !times.isEmpty])
    }

    private func armNextHoldBeep() {
        guard !holdQueue.isEmpty else { return }
        let next = holdQueue.removeFirst()
        arm(for: next, hold: true)
    }

    /// A hold stopped early. Drops the beeps not yet sounding; never cuts one that
    /// is. A rest armed meanwhile (the hold's set ticked by hand) is let through.
    @objc func cancelHold(_ call: CAPPluginCall) {
        record("cancelHold (queued=\(holdQueue.count), ownsPlayer=\(holdOwnsPlayer))")
        holdQueue.removeAll()
        holdRestSeconds = nil
        holdFinalAt = nil
        if holdOwnsPlayer {
            holdOwnsPlayer = false
            let deferred = deferredRestEnd
            deferredRestEnd = nil
            standDown(reason: "cancelHold")
            if let deferred { arm(for: deferred) }
        }
        call.resolve()
    }

    @objc func beepNow(_ call: CAPPluginCall) {
        playImmediately(caller: "beepNow (JS)")
        call.resolve()
    }

    /// `caller` names which of the four call sites triggered this — added
    /// 2026-09-21 chasing a duplicate-beep report where the diary showed
    /// `playImmediately` firing with no preceding `armed beep` line and no way
    /// to tell which path it came from.
    private func playImmediately(caller: String) {
        record("playImmediately (\(caller))")
        if !beepIsSounding { player?.stop() }
        // Nothing is pending after an immediate beep, so the finish delegate must
        // not mistake this for an armed one arriving early.
        armedEndAt = nil
        armedAudioEnd = nil
        holdOwnsPlayer = false
        immediateInFlight = true
        activate(ducking: true)
        guard let p = loadPlayer() else { return }
        p.volume = Self.beepVolume
        p.delegate = self
        player = p
        if !p.play() { record("play() returned false, this beep will not sound") }
    }
}

extension RestAudioPlugin: AVAudioPlayerDelegate {
    /// Stand the session down as soon as the beep finishes so the user's music
    /// un-ducks immediately rather than staying quiet for the rest of the set.
    ///
    /// Unless it was early. `play(atTime:)` runs on the audio hardware clock, and
    /// that clock's zero point moves whenever the hardware idles — so a beep can
    /// arrive well before the rest is actually over. The wall clock is the
    /// authority on whether the rest has ended; if it disagrees, this firing was
    /// the clock slipping, and the right response is to re-arm for what is
    /// genuinely left rather than to call the rest done.
    public func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        // A player we have already replaced finishing its tone. It must not run
        // the teardown, which would deactivate the session out from under the
        // beep that superseded it.
        guard player === self.player else { return }

        // `dev` is the audio-hardware clock now; against the arm record's `base`,
        // (dev - base) is how much hardware time the beep took to arm-and-play.
        // `vs target` is wall-clock: negative means the tone finished before the
        // rest was actually over, i.e. the hardware clock ran ahead of real time
        // between the arm and here. A large negative with keepAlive that was NOT
        // PLAYING at arm is the cold-clock drift this instrumentation is for.
        let vsTarget = armedEndAt.map { Date().timeIntervalSince($0) } ?? 0
        record(String(format: "beep finished (success=%@, dev=%.3f, vs target %+.2fs, keepAlive=%@)",
                      flag ? "y" : "n", player.deviceCurrentTime, vsTarget,
                      keepAlive?.isPlaying == true ? "playing" : "stopped"))
        record("audio at finish: \(audioState())")
        if let target = armedEndAt,
           Date() < target.addingTimeInterval(-Self.earlyToleranceSeconds) {
            // Let the music back up for the gap, then re-arm on the remainder.
            stopDucking()
            arm(for: target, hold: holdOwnsPlayer)
            return
        }
        armedEndAt = nil
        armedAudioEnd = nil
        self.player = nil
        immediateInFlight = false
        let wasHold = holdOwnsPlayer
        holdOwnsPlayer = false
        // More of a hold to sound: keep the session and the keep-alive up and arm
        // the next beep now, in this callback — the webview that would normally
        // drive it may be suspended behind a locked screen.
        if wasHold, !holdQueue.isEmpty {
            stopDucking()
            armNextHoldBeep()
            return
        }
        // A rest was armed while this beep was still sounding; arm it now.
        if let deferred = deferredRestEnd {
            deferredRestEnd = nil
            holdRestSeconds = nil
            holdFinalAt = nil
            stopDucking()
            arm(for: deferred)
            return
        }
        // The hold's last beep with nothing from JS to follow it (phone locked):
        // start the rest here, timed from the beep rather than from now.
        if wasHold, let seconds = holdRestSeconds, let final = holdFinalAt {
            holdRestSeconds = nil
            holdFinalAt = nil
            let restEnd = final.addingTimeInterval(Double(seconds))
            if restEnd.timeIntervalSinceNow > 0.25 {
                record("hold finished, starting its \(seconds)s rest natively")
                armedTitle = "Rest over"
                armedBody = "Next set."
                stopDucking()
                arm(for: restEnd)
                NotificationCenter.default.post(name: .callahanHoldRestStarted, object: nil,
                                                userInfo: ["endAt": restEnd, "totalSeconds": seconds])
                return
            }
        }
        // Drop ducking immediately so music comes back, then stand the session
        // down — the rest is over, so nothing needs the audio clock any more, and
        // nothing needs the app kept alive either. This also completes the
        // teardown standDown() deferred when it found the beep already sounding.
        stopDucking()
        stopKeepAlive()
        deactivate()
        // This is the one point that has actually confirmed, on the wall clock,
        // that the rest is over — including while backgrounded, since the
        // keep-alive is what kept this process alive to reach here at all. Tell
        // the Live Activity now rather than waiting for the app to next become
        // active, which is what previously left the card showing a dead
        // countdown (or the wrong set) until the phone was unlocked.
        NotificationCenter.default.post(name: .callahanRestBeepFinished, object: nil)
    }
}
