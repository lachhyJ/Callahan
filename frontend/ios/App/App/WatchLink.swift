import Capacitor
import ConnectIQ
import UIKit

/// The Bluetooth line to the Callahan app on the Garmin watch. iOS wakes this app
/// when the watch sends a message, even locked or after being killed (state
/// restoration), so it must never depend on the webview.
///
/// In: {"cmd": "ping"}, {"cmd": "done", "id", "ex", "set", "of", "at"},
/// {"cmd": "breather", "id", "ex", "set", "of"} and
/// {"cmd": "rest", "ex", "set", "of", "left" (ms, 0 = skipped)}.
/// Out: {"cmd": "pong"}, {"cmd": "done", "id", "ok"} and {"cmd": "breather", "id", "ok"}.
final class WatchLink: NSObject, IQDeviceEventDelegate, IQAppMessageDelegate {
    static let shared = WatchLink()

    /// The id in watch-app/manifest.xml.
    private let appId = UUID(uuidString: "b7a69a45-60f8-4b54-aac0-21c961d503d9")!
    private let deviceKey = "callahan.watch.device"
    /// A press older than this is not trusted for the set's completion time.
    private static let oldestPress: TimeInterval = 60
    /// When "Connect watch" was last tapped. Kept in UserDefaults because iOS may
    /// kill the app while Garmin Connect is in front.
    private let askedKey = "callahan.watch.askedAt"
    private static let pickWindow: TimeInterval = 300
    private var initialised = false
    /// The watch app pings every 15s out of a rest, so one may be missed.
    private static let heardFor: TimeInterval = 35
    /// When the watch app last sent anything. Main thread only.
    private var lastHeard: Date?

    /// The picked watch's name, or nil.
    var watchName: String? { saved?.friendlyName }

    /// "live" (the watch app is talking), "closed" (Bluetooth only) or "off";
    /// nil with no watch picked.
    var state: String? {
        guard let device = saved, initialised else { return nil }
        guard ConnectIQ.sharedInstance().getDeviceStatus(device) == .connected else { return "off" }
        let heard = lastHeard.map { Date().timeIntervalSince($0) < Self.heardFor } ?? false
        return heard ? "live" : "closed"
    }

    private var saved: IQDevice? {
        guard let parts = UserDefaults.standard.stringArray(forKey: deviceKey), parts.count == 3,
              let id = UUID(uuidString: parts[0]) else { return nil }
        return IQDevice(id: id, modelName: parts[1], friendlyName: parts[2])
    }

    /// At launch. Does nothing until a watch has been picked, so nobody is asked
    /// for Bluetooth permission who has not asked for this.
    func start() {
        guard let device = saved else { return }
        initialise()
        register(device)
    }

    /// Opens Garmin Connect to pick the watch; the answer comes back to `handle`.
    func connect() {
        UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: askedKey)
        initialise()
        ConnectIQ.sharedInstance().showDeviceSelection()
    }

    func handle(url: URL) {
        // Widget links share the scheme. Anything can open a callahan:// URL, so a
        // watch is only taken as the answer to a recent "Connect watch", and only
        // once its name has been confirmed: another app could answer first.
        let asked = UserDefaults.standard.double(forKey: askedKey)
        guard DeepLink.route(for: url) == nil,
              Date().timeIntervalSince1970 - asked < Self.pickWindow else { return }
        initialise()
        guard let device = ConnectIQ.sharedInstance().parseDeviceSelectionResponse(from: url)?.first as? IQDevice
        else { return }
        // Next turn, as at launch the window isn't ready to present on yet.
        DispatchQueue.main.async { self.confirm(device) { self.pick(device) } }
    }

    /// "Not this one" leaves the question open, so the real answer can still arrive.
    private func confirm(_ device: IQDevice, then accept: @escaping () -> Void) {
        let name = [device.friendlyName, device.modelName].compactMap { $0 }.first { !$0.isEmpty } ?? "Unnamed watch"
        let alert = UIAlertController(title: "Connect \u{201C}\(name)\u{201D}?",
                                      message: "It will be able to mark sets done and start rests.",
                                      preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Not this one", style: .cancel))
        alert.addAction(UIAlertAction(title: "Connect", style: .default) { _ in accept() })
        let window = UIApplication.shared.connectedScenes
            .compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
        window?.rootViewController?.present(alert, animated: true)
    }

    private func pick(_ device: IQDevice) {
        UserDefaults.standard.removeObject(forKey: askedKey)
        lastHeard = nil
        UserDefaults.standard.set([device.uuid.uuidString, device.modelName, device.friendlyName], forKey: deviceKey)
        diary("picked \(device.friendlyName ?? "?")")
        register(device)
        NotificationCenter.default.post(name: .callahanWatchPicked, object: nil)
    }

    private func initialise() {
        guard !initialised else { return }
        initialised = true
        ConnectIQ.sharedInstance().initialize(withUrlScheme: "callahan", uiOverrideDelegate: nil,
                                              stateRestorationIdentifier: "online.ljlab.callahan.ciq")
    }

    private func register(_ device: IQDevice) {
        let ciq = ConnectIQ.sharedInstance()!
        ciq.unregister(forAllDeviceEvents: self)
        ciq.unregister(forAllAppMessages: self)
        ciq.register(forDeviceEvents: device, delegate: self)
        ciq.register(forAppMessages: IQApp(uuid: appId, store: appId, device: device), delegate: self)
        diary("registered for \(device.friendlyName ?? "?")")
    }

    func deviceStatusChanged(_ device: IQDevice!, status: IQDeviceStatus) {
        diary("device status \(status.rawValue) (4 = connected)")
    }

    func receivedMessage(_ message: Any!, from app: IQApp!) {
        guard let body = message as? [String: Any], let command = body["cmd"] as? String, let app else { return }
        DispatchQueue.main.async {
            self.lastHeard = Date()
            self.handle(command, body, from: app)
        }
    }

    private func handle(_ command: String, _ body: [String: Any], from app: IQApp) {
        if command == "ping" {
            send(["cmd": "pong"], to: app)
            // What the watch is counting, to compare with this phone's rest.
            if let left = (body["left"] as? NSNumber)?.doubleValue {
                Task { @MainActor in
                    let endAt = await RestTimerStore.shared.endAt
                    let phone = endAt.map { max(0, $0.timeIntervalSinceNow) }
                    diary("watch shows \(left < 0 ? "no rest" : String(format: "%.1fs", left / 1000)), "
                        + "phone \(phone.map { String(format: "%.1fs", $0) } ?? "no rest")")
                }
            }
            return
        }
        // Sent as the watch calls for its rest-over vibration, with the two
        // settings that would swallow it.
        if command == "buzzed" {
            let setting = { (key: String) -> String in
                (body[key] as? NSNumber).map { $0.boolValue ? "on" : "off" } ?? "unknown"
            }
            diary("watch buzzed for rest over: vibration \(setting("vibe")), do not disturb \(setting("dnd"))")
            return
        }
        guard command == "done" || command == "rest" || command == "breather",
              let exercise = body["ex"] as? String,
              let set = (body["set"] as? NSNumber)?.intValue,
              let total = (body["of"] as? NSNumber)?.intValue
        else { return }

        // Held until the card and the server have the change.
        var task = UIBackgroundTaskIdentifier.invalid
        task = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(task) }

        Task { @MainActor in
            defer { UIApplication.shared.endBackgroundTask(task) }
            let store = RestTimerStore.shared

            if command == "rest" {
                guard let left = (body["left"] as? NSNumber)?.doubleValue else { return }
                let end = left > 0 ? Date().addingTimeInterval(left / 1000) : nil
                let applied = await store.restFromWatch(exercise: exercise, set: set, of: total, end: end)
                diary("rest from watch: \(Int(left / 1000))s left, \(applied ? "applied" : "ignored")")
                // JS is told of a skip now. An adjust reaches it through the
                // server follow, which also has the new timer's id: told now, it
                // would schedule a second timer.
                if applied {
                    NotificationCenter.default.post(name: .callahanWatchChangedRest, object: nil,
                                                    userInfo: ["tellJS": end == nil])
                }
                return
            }

            if command == "breather" {
                let tick = await store.breatherFromWatch(exercise: exercise, set: set, of: total)
                diary("breather from watch: \(exercise) \(set)/\(total), \(tick == nil ? "refused" : "started")")
                // Answer before the server calls, as for a tick.
                send(["cmd": "breather", "id": body["id"] ?? 0, "ok": tick != nil], to: app)
                guard let tick else { return }
                await store.publish(tick)
                // After publish, so the server's timer id is known: JS adopts
                // this rest from it rather than scheduling a second timer.
                NotificationCenter.default.post(name: .callahanWatchChangedRest, object: nil,
                                                userInfo: ["tellJS": true])
                return
            }

            let now = Date()
            var pressed = (body["at"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue) } ?? now
            if pressed > now || now.timeIntervalSince(pressed) > Self.oldestPress { pressed = now }
            let tick = await store.tickFromWatch(exercise: exercise, set: set, of: total, at: pressed)
            diary("done from watch: \(exercise) \(set)/\(total), \(tick == nil ? "refused" : "ticked")")
            // Answer before the server calls: a slow connection is not a failed tick.
            send(["cmd": "done", "id": body["id"] ?? 0, "ok": tick != nil], to: app)
            guard let tick else { return }
            await store.publish(tick)
            NotificationCenter.default.post(name: .callahanWatchChangedRest, object: nil,
                                            userInfo: ["tellJS": true])
        }
    }

    private func send(_ message: [String: Any], to app: IQApp) {
        ConnectIQ.sharedInstance().sendMessage(message, to: app, progress: nil) { [weak self] result in
            if result.rawValue != 0 { self?.diary("reply to watch failed (\(result.rawValue))") }
        }
    }

    private func diary(_ message: String) {
        NotificationCenter.default.post(
            name: .callahanDiaryEvent, object: nil,
            userInfo: [CallahanDiary.messageKey: "watch link: \(message)"]
        )
    }
}

private extension Notification.Name {
    static let callahanWatchPicked = Notification.Name("callahanWatchPicked")
}

/// The "Connect watch" control in the web app.
@objc(WatchLinkPlugin)
public class WatchLinkPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WatchLinkPlugin"
    public let jsName = "WatchLink"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise)
    ]

    override public func load() {
        NotificationCenter.default.addObserver(forName: .callahanWatchPicked, object: nil,
                                               queue: .main) { [weak self] _ in
            self?.notifyListeners("picked", data: [:])
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var result: JSObject = ["watch": WatchLink.shared.watchName ?? ""]
            if let state = WatchLink.shared.state { result["state"] = state }
            call.resolve(result)
        }
    }

    @objc func connect(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            WatchLink.shared.connect()
            call.resolve()
        }
    }
}
