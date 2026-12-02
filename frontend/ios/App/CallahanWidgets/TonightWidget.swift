import SwiftUI
import WidgetKit

/// Tomorrow at a glance, for the Sleep Focus home-screen page: the last screen seen
/// before bed.
///
/// Not a training feature; it rides in Callahan for the same reason the quotes widget
/// does (one app to re-sign, and the widget key, CalDAV login and Garmin data are here).
/// The server builds the whole payload (`GET /api/widget/tonight`) and the widget only
/// draws it. A block the server could not fill (weather down, no recovery row yet) is
/// simply absent from the payload, so the widget leaves that line out rather than
/// showing a gap. The agenda is the exception: a calendar that cannot be read says so,
/// because "nothing on" would be a lie.
///
/// Shown only under Sleep Focus, so it refreshes on an evening schedule rather than
/// all day. Meaning is carried by position and weight, not colour, because Clear and
/// Tinted recolour everything to one accent.

// MARK: - Data

struct TonightPayload: Codable, Equatable {
    struct Event: Codable, Equatable {
        let title: String
        /// Wall-clock minutes from midnight; nil for an all-day event. `endMinute`
        /// can pass 1440 for an event that runs past midnight.
        let startMinute: Int?
        let endMinute: Int?
        let allDay: Bool
        let location: String?
    }

    struct Recovery: Codable, Equatable {
        let date: String
        let sleepSeconds: Int?
        let sleepScore: Int?
        let hrvLastNight: Int?
        let hrvWeeklyAvg: Int?
        let hrvStatus: String?
    }

    struct Weather: Codable, Equatable {
        /// Nil at home.
        let place: String?
        let word: String
        let highC: Int?
        let gustKmh: Int
        let rainChance: Int
        let rainMmMin: Double
        let rainMmMax: Double
        /// "Rain likely 4pm-7pm"; nil on a dry day.
        let rainWindow: String?
        /// "location 2d old" when the phone has not reported for a while.
        let note: String?
    }

    /// Today's and tomorrow's training days, "yyyy-MM-dd", from the server.
    let today: String
    let day: String
    let agenda: [Event]
    let agendaUnavailable: Bool
    let week: WeekPayload?
    let status: TrainingStatusPayload?
    let recovery: Recovery?
    let weather: Weather?
    let quotes: [WidgetQuote]
}

enum TonightState {
    case ok(TonightPayload, fetchFailed: Bool)
    case notConfigured
    case error(String)
}

struct TonightEntry: TimelineEntry {
    let date: Date
    let state: TonightState
}

// MARK: - Formatting (pure, so they can be checked on their own)

enum TonightFormat {
    /// 450 -> "7:30 am", 720 -> "12 pm", 0 -> "12 am". Minutes past 1440 wrap.
    static func clock(minutes: Int) -> String {
        let m = ((minutes % 1440) + 1440) % 1440
        let h24 = m / 60, min = m % 60
        let h12 = h24 % 12 == 0 ? 12 : h24 % 12
        let suffix = h24 < 12 ? "am" : "pm"
        return min == 0 ? "\(h12) \(suffix)" : "\(h12):" + String(format: "%02d", min) + " \(suffix)"
    }

    /// 480 -> "8am", 1320 -> "10pm", 1500 -> "1am". Whole hours only, for the strip's scale.
    static func hourLabel(minutes: Int) -> String {
        let h24 = (((minutes / 60) % 24) + 24) % 24
        let h12 = h24 % 12 == 0 ? 12 : h24 % 12
        return "\(h12)" + (h24 < 12 ? "am" : "pm")
    }

    /// 25920 -> "7h 12m".
    static func duration(seconds: Int) -> String {
        let minutes = seconds / 60
        return minutes % 60 == 0 ? "\(minutes / 60)h" : "\(minutes / 60)h \(minutes % 60)m"
    }

    /// "yyyy-MM-dd" -> "Thu 3 Dec".
    static func dayLabel(_ iso: String) -> String {
        let parser = DateFormatter()
        parser.calendar = Calendar(identifier: .gregorian)
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.dateFormat = "yyyy-MM-dd"
        guard let date = parser.date(from: iso) else { return iso }
        return date.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
    }

    /// Rain as "2-5mm", or "0mm" on a dry day.
    static func rain(min: Double, max: Double) -> String {
        func n(_ v: Double) -> String { v == v.rounded() ? String(Int(v)) : String(format: "%.1f", v) }
        return min == max ? "\(n(max))mm" : "\(n(min))-\(n(max))mm"
    }
}

extension TonightPayload {
    /// The program sessions planned for tomorrow (a "Planned" chip on tomorrow's
    /// weekday), by their short names.
    var plannedTomorrow: [String] {
        guard let week, let index = weekdayIndex(of: day),
              let tomorrow = week.days.first(where: { $0.dayOfWeek == index })
        else { return [] }
        return tomorrow.chips.filter { $0.plan == "Planned" }.map(\.short)
    }

    /// The quote for the training day the device is in, the same pick the lock-screen
    /// widget makes.
    func quote(now: Date) -> String? {
        QuotePicker.pick(from: quotes, dayKey: QuotePicker.dayKey(for: now))?.text
    }

    static let sample = TonightPayload(
        today: "2026-12-02", day: "2026-12-03",
        agenda: [
            .init(title: "Birthday: Sam", startMinute: nil, endMinute: nil, allDay: true, location: nil),
            .init(title: "Gym", startMinute: 450, endMinute: 510, allDay: false, location: "Anytime Fitness"),
            .init(title: "Dentist", startMinute: 600, endMinute: 660, allDay: false, location: "Malvern"),
            .init(title: "Shift", startMinute: 720, endMinute: 1020, allDay: false, location: nil),
            .init(title: "Chilly training", startMinute: 1140, endMinute: 1260, allDay: false, location: "Princes Park"),
        ],
        agendaUnavailable: false,
        week: nil,
        status: TrainingStatusPayload(date: "2026-12-02", code: 7, acwrRatio: 1.1, acuteLoad: 310, chronicLoad: 282),
        recovery: .init(date: "2026-12-02", sleepSeconds: 25_920, sleepScore: 82, hrvLastNight: 54, hrvWeeklyAvg: 58, hrvStatus: "BALANCED"),
        weather: .init(place: nil, word: "Showers", highC: 24, gustKmh: 33, rainChance: 80,
                       rainMmMin: 2, rainMmMax: 5, rainWindow: "Rain likely 4pm-7pm", note: nil),
        quotes: [WidgetQuote(id: 1, text: "Bring Him with you")])
}

// MARK: - Provider

struct TonightProvider: TimelineProvider {

    private static let cacheKey = "callahan.widget.lastTonight"
    /// The widget is seen at night, so it refreshes often from the evening to the
    /// small hours and once an afternoon otherwise. An app launch or a write also
    /// forces a reload (`WidgetBridge.reload()`).
    private static let eveningInterval: TimeInterval = 30 * 60
    private static let errorRetryInterval: TimeInterval = 15 * 60
    private static let eveningStartHour = 17
    private static let eveningEndHour = 3

    func placeholder(in context: Context) -> TonightEntry {
        TonightEntry(date: .now, state: .ok(.sample, fetchFailed: false))
    }

    func getSnapshot(in context: Context, completion: @escaping (TonightEntry) -> Void) {
        completion(placeholder(in: context))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TonightEntry>) -> Void) {
        Task {
            let now = Date()
            let (state, next) = await Self.load(now: now)
            completion(Timeline(entries: [TonightEntry(date: now, state: state)], policy: .after(now.addingTimeInterval(next))))
        }
    }

    /// 30 minutes while it is evening or night, otherwise until 5 pm.
    static func nextRefresh(after now: Date, calendar: Calendar = .current) -> TimeInterval {
        let hour = calendar.component(.hour, from: now)
        if hour >= eveningStartHour || hour < eveningEndHour { return eveningInterval }
        let evening = calendar.date(bySettingHour: eveningStartHour, minute: 0, second: 0, of: now) ?? now.addingTimeInterval(3 * 3600)
        return max(evening.timeIntervalSince(now), eveningInterval)
    }

    private static func load(now: Date) async -> (TonightState, TimeInterval) {
        switch await WidgetAPI.fetch("/api/widget/tonight", as: TonightPayload.self) {
        case let .ok(payload):
            WidgetAPI.store(payload, key: cacheKey)
            return (.ok(payload, fetchFailed: false), nextRefresh(after: now))
        case .noContent:
            return (.error("Nothing to show"), errorRetryInterval)
        case .rejected:
            // Wrong or rotated key: worth seeing rather than quietly serving the cache.
            return (.error("Callahan: widget key"), errorRetryInterval)
        case .notConfigured:
            return (.notConfigured, nextRefresh(after: now))
        case let .failure(message):
            // A dropped connection keeps the last payload on screen, marked as such.
            if let cached = WidgetAPI.stored(key: cacheKey, as: TonightPayload.self) {
                return (.ok(cached, fetchFailed: true), errorRetryInterval)
            }
            return (.error(message), errorRetryInterval)
        }
    }
}

// MARK: - View

struct TonightWidgetView: View {
    let entry: TonightEntry

    var body: some View {
        Group {
            switch entry.state {
            case let .ok(payload, fetchFailed):
                TonightContent(payload: payload, fetchFailed: fetchFailed, now: entry.date)
            case .notConfigured:
                TonightMessage(title: "Not configured", detail: "Add the widget key")
            case let .error(message):
                TonightMessage(title: "Tonight", detail: message)
            }
        }
        .widgetURL(DeepLink.dashboard)
        .containerBackground(.fill.tertiary, for: .widget)
    }
}

private struct TonightContent: View {
    let payload: TonightPayload
    let fetchFailed: Bool
    let now: Date

    /// Rows that fit under the header and the day strip without crowding the lines below.
    private let maxRows = 5

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            header
            if !payload.agendaUnavailable, payload.agenda.contains(where: { !$0.allDay && $0.startMinute != nil }) {
                DayStrip(events: payload.agenda)
            }
            agenda
            Spacer(minLength: 0)
            Divider()
            facts
            if let quote = payload.quote(now: now) {
                Text(quote)
                    .font(.caption.italic())
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
        }
        .padding(.vertical, 2)
    }

    // MARK: Header

    private var header: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 0) {
                Text("TOMORROW")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                Text(TonightFormat.dayLabel(payload.day))
                    .font(.title3.weight(.bold))
            }
            Spacer(minLength: 8)
            if fetchFailed {
                Image(systemName: "clock.badge.exclamationmark").font(.caption)
            }
            if let weather = payload.weather {
                VStack(alignment: .trailing, spacing: 0) {
                    Text([weather.highC.map { "\($0)°" }, weather.word].compactMap { $0 }.joined(separator: " "))
                        .font(.subheadline.weight(.semibold))
                    Text(weatherDetail(weather))
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
        }
    }

    private func weatherDetail(_ w: TonightPayload.Weather) -> String {
        var parts: [String] = []
        if let place = w.place { parts.append(place) }
        parts.append(w.rainWindow ?? (w.rainChance > 0 ? "\(w.rainChance)% rain" : "Dry"))
        if w.gustKmh >= 30 { parts.append("gusts \(w.gustKmh)") }
        if let note = w.note { parts.append(note) }
        return parts.joined(separator: " · ")
    }

    // MARK: Agenda

    @ViewBuilder private var agenda: some View {
        if payload.agendaUnavailable {
            Label("Calendar unavailable", systemImage: "exclamationmark.triangle")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        } else if payload.agenda.isEmpty {
            Text("Nothing on")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        } else {
            let shown = Array(payload.agenda.prefix(maxRows))
            VStack(alignment: .leading, spacing: 5) {
                ForEach(Array(shown.enumerated()), id: \.offset) { _, event in
                    EventRow(event: event)
                }
                if payload.agenda.count > shown.count {
                    Text("+\(payload.agenda.count - shown.count) more")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .padding(.leading, EventRow.timeWidth + 8)
                }
            }
        }
    }

    // MARK: Training and recovery

    private var facts: some View {
        VStack(alignment: .leading, spacing: 3) {
            if let line = trainingLine {
                Label(line, systemImage: "figure.run")
            }
            if let line = recoveryLine {
                Label(line, systemImage: "bed.double")
            }
        }
        .font(.caption)
        .labelStyle(.titleAndIcon)
        .lineLimit(1)
        .minimumScaleFactor(0.8)
    }

    /// "Planned: G1 · Overreaching, ACWR 1.7 · Left: Field 2". Whichever parts exist.
    private var trainingLine: String? {
        var parts: [String] = []
        let planned = payload.plannedTomorrow
        if !planned.isEmpty { parts.append("Planned: " + planned.joined(separator: ", ")) }
        if let status = payload.status {
            let style = StatusStyle.forCode(status.code)
            parts.append(status.acwrRatio.map { "\(style.label) · ACWR " + String(format: "%.1f", $0) } ?? style.label)
        }
        // Planned chips are program sessions not yet done, so they are a subset of Left;
        // when they are all of it, "Left" would repeat the planned session.
        if let week = payload.week, !week.left.isEmpty, week.left.count > planned.count { parts.append(week.leftText) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// "Slept 7h 12m · score 82 · HRV 54 (avg 58)".
    private var recoveryLine: String? {
        guard let r = payload.recovery else { return nil }
        var parts: [String] = []
        if let s = r.sleepSeconds { parts.append("Slept " + TonightFormat.duration(seconds: s)) }
        if let score = r.sleepScore { parts.append("score \(score)") }
        if let hrv = r.hrvLastNight {
            parts.append(r.hrvWeeklyAvg.map { "HRV \(hrv) (avg \($0))" } ?? "HRV \(hrv)")
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

private struct EventRow: View {
    /// Wide enough for "12:45 pm" on one line at caption size.
    static let timeWidth: CGFloat = 62

    let event: TonightPayload.Event

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            VStack(alignment: .leading, spacing: 0) {
                Text(event.allDay ? "All day" : TonightFormat.clock(minutes: event.startMinute ?? 0))
                    .font(.caption.weight(.semibold).monospacedDigit())
                if !event.allDay, let end = event.endMinute {
                    Text(TonightFormat.clock(minutes: end))
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
            }
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .fixedSize()
            .frame(width: Self.timeWidth, alignment: .leading)
            VStack(alignment: .leading, spacing: 0) {
                Text(event.title)
                    .font(.subheadline.weight(.medium))
                    .lineLimit(1)
                if let location = event.location {
                    Text(location)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
        }
    }
}

/// The day's timed events as blocks on one line, so the shape of the day (a long shift,
/// a free afternoon) shows at a glance, like the system Calendar widget's time blocks
/// but without its empty early-morning hours: the strip spans 8 am to 10 pm, widened to
/// the whole hour around anything earlier or later. Overlaps draw on top of each other,
/// each block translucent so they still read. Shape only, so it survives Clear and Tinted.
struct DayStrip: View {
    let events: [TonightPayload.Event]

    /// (start, end) minutes for the timed events; an event with no end gets a sliver.
    private var spans: [(Int, Int)] {
        events.compactMap { e in
            guard !e.allDay, let start = e.startMinute else { return nil }
            return (start, max(e.endMinute ?? start, start + 15))
        }
    }

    private var range: (lo: Int, hi: Int) {
        let lo = min(8 * 60, (spans.map(\.0).min() ?? 480) / 60 * 60)
        let latest = spans.map(\.1).max() ?? 1320
        // Past midnight is allowed (a late shift), capped at 3 am.
        let hi = min(max(22 * 60, (latest + 59) / 60 * 60), 27 * 60)
        return (lo, hi)
    }

    var body: some View {
        let (lo, hi) = range
        let width = Double(hi - lo)
        VStack(spacing: 2) {
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(.primary.opacity(0.12))
                    ForEach(Array(spans.enumerated()), id: \.offset) { _, span in
                        let start = Double(max(span.0, lo) - lo) / width
                        let end = Double(min(span.1, hi) - lo) / width
                        RoundedRectangle(cornerRadius: 3)
                            .fill(.primary.opacity(0.55))
                            .frame(width: max(3, (end - start) * geo.size.width))
                            .offset(x: start * geo.size.width)
                    }
                }
            }
            .frame(height: 10)
            HStack {
                Text(TonightFormat.hourLabel(minutes: lo))
                Spacer()
                Text(TonightFormat.hourLabel(minutes: (lo + hi) / 2 / 60 * 60))
                Spacer()
                Text(TonightFormat.hourLabel(minutes: hi))
            }
            .font(.system(size: 9).monospacedDigit())
            .foregroundStyle(.secondary)
        }
        .widgetAccentable()
    }
}

private struct TonightMessage: View {
    let title: String
    let detail: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("TONIGHT").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
            Spacer(minLength: 0)
            Text(title).font(.headline)
            Text(detail).font(.caption).foregroundStyle(.secondary)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}

// MARK: - Widget

struct TonightWidget: Widget {
    let kind = "TonightWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: TonightProvider()) { entry in
            TonightWidgetView(entry: entry)
        }
        .configurationDisplayName("Tonight")
        .description("Tomorrow's agenda, weather and training, for the bedtime page.")
        .supportedFamilies([.systemLarge])
    }
}

#Preview("Large", as: .systemLarge) {
    TonightWidget()
} timeline: {
    TonightEntry(date: .now, state: .ok(.sample, fetchFailed: false))
    TonightEntry(date: .now, state: .ok(.sample, fetchFailed: true))
    TonightEntry(date: .now, state: .error("Can't reach Callahan"))
}
