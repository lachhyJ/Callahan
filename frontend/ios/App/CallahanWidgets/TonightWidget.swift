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
/// The two ends of the day differ. Looking ahead (from midday, the bedtime view) it is
/// the weather and the planned session in a strip over a full-width grid. Briefing on the
/// day under way (the morning) it has last night's sleep and HRV, the weather and the
/// training status in a column beside the grid. Both name the first timed thing in the
/// header.
///
/// Shown only under Sleep Focus, so it refreshes on an evening schedule rather than
/// all day. The day is drawn as a grid of time blocks, as in Calendar, with each block
/// in its calendar's colour. Colour only matches Calendar; nothing depends on it, since
/// Clear and Tinted recolour everything to one accent.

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
        /// The event's calendar colour, "#RRGGBB"; nil draws it grey.
        let color: String?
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
    /// 480 -> "8a", 1320 -> "10p", 1500 -> "1a". Whole hours only, for the grid's marks.
    static func hourLabel(minutes: Int) -> String {
        let h24 = (((minutes / 60) % 24) + 24) % 24
        let h12 = h24 % 12 == 0 ? 12 : h24 % 12
        return "\(h12)" + (h24 < 12 ? "a" : "p")
    }

    /// 390, 870 -> "6:30–2:30". No am/pm: the grid's hour marks carry that.
    static func range(start: Int, end: Int?) -> String {
        func c(_ minutes: Int) -> String {
            let m = ((minutes % 1440) + 1440) % 1440
            let h12 = (m / 60) % 12 == 0 ? 12 : (m / 60) % 12
            return m % 60 == 0 ? "\(h12)" : "\(h12):" + String(format: "%02d", m % 60)
        }
        return end.map { c(start) + "–" + c($0) } ?? c(start)
    }

    /// 270 -> "4h 30m", 60 -> "1h", 45 -> "45m".
    static func span(minutes: Int) -> String {
        let h = minutes / 60, m = minutes % 60
        if h == 0 { return "\(m)m" }
        return m == 0 ? "\(h)h" : "\(h)h \(m)m"
    }

    /// "#9B6BE6" -> that colour; anything else is grey.
    static func color(_ hex: String?) -> Color {
        guard let hex, hex.count == 7, hex.first == "#", let v = UInt32(hex.dropFirst(), radix: 16) else { return .gray }
        return Color(hex: v)
    }

    /// "2–8 mm", "3 mm", "0.4 mm".
    static func millimetres(min: Double, max: Double) -> String {
        func n(_ v: Double) -> String { v == v.rounded() ? String(Int(v)) : String(format: "%.1f", v) }
        return (min < max ? "\(n(min))–\(n(max))" : n(max)) + " mm"
    }

    /// "80% rain · 2–8 mm · gusts 45 · Geelong", with the rain window in place of the
    /// chance when there is one, and just "Dry" when neither chance nor amount is given.
    static func weatherDetail(_ w: TonightPayload.Weather) -> String {
        var parts: [String] = []
        if let rain = w.rainWindow ?? (w.rainChance > 0 ? "\(w.rainChance)% rain" : nil) {
            parts += [rain, millimetres(min: w.rainMmMin, max: w.rainMmMax)]
        } else if w.rainMmMax > 0 {
            parts.append(millimetres(min: w.rainMmMin, max: w.rainMmMax))
        } else {
            parts.append("Dry")
        }
        if w.gustKmh >= 30 { parts.append("gusts \(w.gustKmh)") }
        if let place = w.place { parts.append(place) }
        if let note = w.note { parts.append(note) }
        return parts.joined(separator: " · ")
    }

    /// "6:30 · Maccas" for the day's first timed event, nil when nothing is timed. A
    /// start from midday on gets a "p", since the header has no hour marks to say which.
    static func firstUp(_ events: [TonightPayload.Event]) -> String? {
        let timed = events.compactMap { e in e.allDay ? nil : e.startMinute.map { (start: $0, title: e.title) } }
        guard let first = timed.min(by: { $0.start < $1.start }) else { return nil }
        let pm = ((first.start % 1440) + 1440) % 1440 >= 720
        return range(start: first.start, end: nil) + (pm ? "p" : "") + " · " + first.title
    }

    /// An SF Symbol for the forecast's word ("Mostly sunny", "Showers").
    static func weatherSymbol(_ word: String) -> String {
        let w = word.lowercased()
        if w.contains("storm") || w.contains("thunder") { return "cloud.bolt.rain.fill" }
        if w.contains("shower") || w.contains("rain") || w.contains("drizzle") { return "cloud.rain.fill" }
        if w.contains("snow") || w.contains("hail") { return "cloud.snow.fill" }
        if w.contains("fog") || w.contains("haz") || w.contains("mist") { return "cloud.fog.fill" }
        if w.contains("wind") { return "wind" }
        if w.contains("partly") || w.contains("mostly cloudy") { return "cloud.sun.fill" }
        if w.contains("cloud") || w.contains("overcast") { return "cloud.fill" }
        return "sun.max.fill"
    }

    /// 25920 -> "7h 12m".
    static func duration(seconds: Int) -> String {
        let minutes = seconds / 60
        return minutes % 60 == 0 ? "\(minutes / 60)h" : "\(minutes / 60)h \(minutes % 60)m"
    }

    /// "yyyy-MM-dd" -> "Thu 3 Dec".
    static func dayLabel(_ iso: String) -> String {
        guard let date = date(iso) else { return iso }
        return date.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
    }

    /// The header's word for the day shown, against the training day the device is in,
    /// since a cached payload can be hours or days old. Nil when that day is already
    /// over and the data could not be refreshed. A fresh payload that falls outside
    /// today and tomorrow (the app and the phone in different time zones) goes by the
    /// server's own today.
    static func heading(day: String, serverToday: String, fetchFailed: Bool, now: Date) -> String? {
        let today = QuotePicker.dayKey(for: now)
        if day == today { return "TODAY" }
        if day == adding(days: 1, to: today) { return "TOMORROW" }
        if fetchFailed && day < today { return nil }
        return day == serverToday ? "TODAY" : "TOMORROW"
    }

    /// A recovery row is dated by the morning its sleep ended. Anything older than this
    /// training day's is named by the evening it began, so an old night can't pass as
    /// last night's.
    static func sleepLabel(rowDate: String, now: Date) -> String {
        guard rowDate < QuotePicker.dayKey(for: now),
              let evening = date(adding(days: -1, to: rowDate))
        else { return "LAST NIGHT" }
        return evening.formatted(.dateTime.weekday(.abbreviated)).uppercased() + " NIGHT"
    }

    private static func isoFormatter() -> DateFormatter {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }

    private static func date(_ iso: String) -> Date? { isoFormatter().date(from: iso) }

    private static func adding(days: Int, to iso: String) -> String {
        guard let from = date(iso), let to = Calendar.current.date(byAdding: .day, value: days, to: from)
        else { return iso }
        return isoFormatter().string(from: to)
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
            .init(title: "disc golf", startMinute: nil, endMinute: nil, allDay: true, location: nil, color: "#9B6BE6"),
            .init(title: "Megan Presentation Night", startMinute: nil, endMinute: nil, allDay: true, location: nil, color: "#9B6BE6"),
            .init(title: "Maccas", startMinute: 390, endMinute: 870, allDay: false, location: nil, color: "#9B6BE6"),
            .init(title: "Listen to Lydia's message", startMinute: 600, endMinute: 630, allDay: false, location: nil, color: "#9B6BE6"),
            .init(title: "field 1", startMinute: 915, endMinute: 975, allDay: false, location: nil, color: "#E0558F"),
            .init(title: "presentation night", startMinute: 1110, endMinute: 1170, allDay: false, location: nil, color: "#9B6BE6"),
        ],
        agendaUnavailable: false,
        week: nil,
        status: TrainingStatusPayload(date: "2026-12-02", code: 7, acwrRatio: 1.1, acuteLoad: 310, chronicLoad: 282),
        recovery: .init(date: "2026-12-02", sleepSeconds: 25_920, sleepScore: 82, hrvLastNight: 54, hrvWeeklyAvg: 58, hrvStatus: "BALANCED"),
        weather: .init(place: nil, word: "Mostly sunny", highC: 28, gustKmh: 39, rainChance: 5,
                       rainMmMin: 0, rainMmMax: 0, rainWindow: nil, note: nil),
        quotes: [WidgetQuote(id: 1, text: "Bring Him with you")])
}

// MARK: - Provider

struct TonightProvider: TimelineProvider {

    private static let cacheKey = "callahan.widget.lastTonight"
    /// Seen at night and first thing in the morning, so it refreshes every half hour
    /// from the evening to the small hours, hourly through the morning, and not at all
    /// over the afternoon. It also refreshes on the hours the server changes which day
    /// it shows (3 am and midday). An app launch or a write also forces a reload
    /// (`WidgetBridge.reload()`).
    private static let eveningInterval: TimeInterval = 30 * 60
    private static let morningInterval: TimeInterval = 60 * 60
    private static let errorRetryInterval: TimeInterval = 15 * 60
    private static let eveningStartHour = 17
    /// The training-day cutoff, and the hour the server stops briefing on today and
    /// looks ahead (`WidgetController.TonightLooksAheadFromHour`).
    private static let cutoffHour = 3
    private static let middayHour = 12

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

    /// Half-hourly in the evening and night, hourly in the morning, otherwise not until
    /// 5 pm; never past the next 3 am, midday or 5 pm, so the day shown flips on time.
    static func nextRefresh(after now: Date, calendar: Calendar = .current) -> TimeInterval {
        let hour = calendar.component(.hour, from: now)
        let interval: TimeInterval
        if hour >= eveningStartHour || hour < cutoffHour { interval = eveningInterval }
        else if hour < middayHour { interval = morningInterval }
        else { interval = .infinity }
        let boundary = [cutoffHour, middayHour, eveningStartHour]
            .compactMap { calendar.nextDate(after: now, matching: DateComponents(hour: $0, minute: 0, second: 0), matchingPolicy: .nextTime) }
            .min()
            .map { $0.timeIntervalSince(now) } ?? interval
        return max(min(interval, boundary), 60)
    }

    private static func load(now: Date) async -> (TonightState, TimeInterval) {
        switch await WidgetAPI.fetch("/api/widget/tonight", as: TonightPayload.self, ownKey: "TonightWidgetKey") {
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
                if let heading = TonightFormat.heading(day: payload.day, serverToday: payload.today,
                                                       fetchFailed: fetchFailed, now: entry.date) {
                    TonightContent(payload: payload, heading: heading, fetchFailed: fetchFailed, now: entry.date)
                } else {
                    TonightMessage(title: "Out of date",
                                   detail: "Can't reach Callahan. Last loaded for \(TonightFormat.dayLabel(payload.day)).")
                }
            case .notConfigured:
                TonightMessage(title: "Not configured", detail: "Add the widget key")
            case let .error(message):
                TonightMessage(title: "Tonight", detail: message)
            }
        }
        .widgetURL(DeepLink.open)
        .containerBackground(.fill.tertiary, for: .widget)
    }
}

private struct TonightContent: View {
    let payload: TonightPayload
    /// "TODAY" or "TOMORROW".
    let heading: String
    let fetchFailed: Bool
    let now: Date

    private var allDay: [TonightPayload.Event] { payload.agenda.filter(\.allDay) }
    private var timed: [TonightPayload.Event] { payload.agenda.filter { !$0.allDay && $0.startMinute != nil } }

    /// Looking ahead to tomorrow, as opposed to the morning briefing on today.
    private var evening: Bool { heading == "TOMORROW" }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            header
            if evening { EveningStrip(payload: payload) }
            if !payload.agendaUnavailable, !allDay.isEmpty {
                HStack(spacing: 4) {
                    ForEach(Array(allDay.prefix(4).enumerated()), id: \.offset) { _, event in
                        AllDayChip(event: event)
                    }
                    if allDay.count > 4 {
                        Text("+\(allDay.count - 4)")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(.secondary)
                            .fixedSize()
                    }
                }
            }
            HStack(alignment: .top, spacing: 10) {
                grid
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                if !evening {
                    InfoPanel(payload: payload, now: now)
                        .frame(width: 116)
                }
            }
            .frame(maxHeight: .infinity)
            if let quote = payload.quote(now: now) {
                Text(quote)
                    .font(.caption.italic())
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
        .padding(.vertical, 2)
    }

    private var header: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 0) {
                Text(heading)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                Text(TonightFormat.dayLabel(payload.day))
                    .font(.title3.weight(.bold))
            }
            Spacer(minLength: 8)
            if fetchFailed {
                Image(systemName: "clock.badge.exclamationmark").font(.caption)
            }
            if !payload.agendaUnavailable, let first = TonightFormat.firstUp(payload.agenda) {
                VStack(alignment: .trailing, spacing: 0) {
                    Text("FIRST UP")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Text(first)
                        .font(.title3.weight(.semibold))
                        .lineLimit(1)
                }
            }
        }
    }

    @ViewBuilder private var grid: some View {
        if payload.agendaUnavailable {
            Label("Calendar unavailable", systemImage: "exclamationmark.triangle")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        } else if timed.isEmpty {
            Text(allDay.isEmpty ? "Nothing on" : "Nothing timed")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        } else {
            DayGrid(events: timed)
        }
    }
}

private struct AllDayChip: View {
    let event: TonightPayload.Event

    var body: some View {
        let color = TonightFormat.color(event.color)
        Text(event.title)
            .font(.system(size: 10, weight: .semibold))
            .lineLimit(1)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(color.opacity(0.33), in: RoundedRectangle(cornerRadius: 4))
            .overlay(alignment: .leading) {
                UnevenRoundedRectangle(topLeadingRadius: 4, bottomLeadingRadius: 4)
                    .fill(color)
                    .frame(width: 3)
                    .widgetAccentable()
            }
    }
}

// MARK: Day grid

/// Where each timed event sits on the day grid, worked out apart from the drawing so the
/// folding rule can be checked on its own.
///
/// The day runs 6 am to 10 pm at one scale, widened to the hour around anything earlier
/// or later. Every block is at least one line of text tall. A free stretch of an hour or
/// more folds to a thin "3h free" band only when that floor would push a block into the
/// next one in its column; the longest stretch folds first, and folding stops as soon as
/// nothing collides. On most days nothing folds.
///
/// Overlaps follow Calendar: an event wholly inside a longer one (a reminder during a
/// shift) sits on top of it, indented, and keeps the width; events that only partly
/// overlap share the width side by side.
struct DayGridLayout {
    struct Block {
        let index: Int
        let top: CGFloat
        let height: CGFloat
        /// Side-by-side column and how many share the width.
        let column: Int
        let columns: Int
        /// 0 for a top-level event, 1 for one sitting on top of it, and so on.
        let depth: Int
    }
    struct Fold { let top: CGFloat; let minutes: Int }
    struct Mark { let top: CGFloat; let minute: Int }

    static let minBlock: CGFloat = 13
    static let foldHeight: CGFloat = 16

    let blocks: [Block]
    let folds: [Fold]
    let marks: [Mark]

    private struct Span { let index: Int; let a: Int; let b: Int; var depth = 0; var parent: Int?; var column = 0; var columns = 1 }
    private struct Segment { let fold: Bool; let a: Int; let b: Int; var y: CGFloat = 0 }

    init(events: [TonightPayload.Event], height: CGFloat) {
        var spans: [Span] = events.enumerated().compactMap { i, e in
            guard !e.allDay, let start = e.startMinute else { return nil }
            return Span(index: i, a: start, b: max(e.endMinute ?? start + 30, start + 15))
        }
        let lo = min(6 * 60, (spans.map(\.a).min() ?? 360) / 60 * 60)
        let hi = min(max(22 * 60, ((spans.map(\.b).max() ?? 1320) + 59) / 60 * 60), 27 * 60)
        spans = spans.map { var s = $0; s = Span(index: s.index, a: max(s.a, lo), b: max(min(s.b, hi), max(s.a, lo) + 1)); return s }
            .sorted { $0.a != $1.a ? $0.a < $1.a : $0.b > $1.b }

        // Nesting: the deepest earlier, longer event that wholly contains this one.
        for i in spans.indices {
            let s = spans[i]
            let container = spans[..<i].indices
                .filter { spans[$0].a <= s.a && s.b <= spans[$0].b && spans[$0].b - spans[$0].a > s.b - s.a }
                .max { spans[$0].depth < spans[$1].depth }
            if let c = container { spans[i].depth = spans[c].depth + 1; spans[i].parent = c }
        }
        // Side-by-side columns among top-level events that overlap.
        var cluster: [Int] = [], clusterEnd = Int.min, laneEnds: [Int] = []
        func flush() { for i in cluster { spans[i].columns = laneEnds.count }; cluster = []; laneEnds = [] }
        for i in spans.indices where spans[i].parent == nil {
            if spans[i].a >= clusterEnd { flush() }
            var lane = laneEnds.firstIndex { $0 <= spans[i].a } ?? -1
            if lane < 0 { lane = laneEnds.count; laneEnds.append(0) }
            laneEnds[lane] = spans[i].b; spans[i].column = lane
            cluster.append(i); clusterEnd = max(clusterEnd, spans[i].b)
        }
        flush()
        for i in spans.indices {
            var root = i
            while let p = spans[root].parent { root = p }
            spans[i].column = spans[root].column; spans[i].columns = spans[root].columns
        }

        // Free stretches, longest first, as fold candidates.
        var gaps: [(a: Int, b: Int)] = [], reached = lo
        for s in spans.sorted(by: { $0.a < $1.a }) {
            if s.a > reached { gaps.append((reached, s.a)) }
            reached = max(reached, s.b)
        }
        if hi > reached { gaps.append((reached, hi)) }
        let foldable = gaps.filter { $0.b - $0.a >= 60 }.sorted { $0.b - $0.a > $1.b - $1.a }

        func segments(folding count: Int) -> [Segment] {
            var segs: [Segment] = [], t = lo
            for g in foldable.prefix(count).sorted(by: { $0.a < $1.a }) {
                if g.a > t { segs.append(Segment(fold: false, a: t, b: g.a)) }
                segs.append(Segment(fold: true, a: g.a, b: g.b)); t = g.b
            }
            if hi > t { segs.append(Segment(fold: false, a: t, b: hi)) }
            let busy = segs.filter { !$0.fold }.reduce(0) { $0 + $1.b - $1.a }
            let k = (height - CGFloat(count) * Self.foldHeight) / CGFloat(max(busy, 1))
            var y: CGFloat = 0
            for i in segs.indices { segs[i].y = y; y += segs[i].fold ? Self.foldHeight : CGFloat(segs[i].b - segs[i].a) * k }
            return segs
        }
        func position(_ m: Int, _ segs: [Segment], _ k: CGFloat) -> CGFloat {
            let seg = segs.first { !$0.fold && m >= $0.a && m <= $0.b } ?? segs.first { m >= $0.a && m <= $0.b } ?? segs[segs.count - 1]
            return seg.y + (seg.fold ? 0 : CGFloat(m - seg.a) * k)
        }
        func scale(_ segs: [Segment], _ count: Int) -> CGFloat {
            let busy = segs.filter { !$0.fold }.reduce(0) { $0 + $1.b - $1.a }
            return (height - CGFloat(count) * Self.foldHeight) / CGFloat(max(busy, 1))
        }
        func collides(_ segs: [Segment], _ k: CGFloat) -> Bool {
            for x in spans {
                for n in spans where n.column == x.column && n.depth == x.depth && n.parent == x.parent && n.a >= x.b && n.index != x.index {
                    if position(x.a, segs, k) + Self.minBlock > position(n.a, segs, k) + 0.5 { return true }
                }
            }
            return false
        }

        var count = 0
        var segs = segments(folding: 0)
        while collides(segs, scale(segs, count)) && count < foldable.count {
            count += 1
            segs = segments(folding: count)
        }
        let k = scale(segs, count)

        blocks = spans.map { s in
            let top = position(s.a, segs, k)
            return Block(index: s.index, top: top, height: max(Self.minBlock, position(s.b, segs, k) - top),
                         column: s.column, columns: s.columns, depth: s.depth)
        }
        folds = segs.filter(\.fold).map { Fold(top: $0.y, minutes: $0.b - $0.a) }
        // Hour marks every 3 hours, plus one where the scale resumes after a fold.
        var marks: [Mark] = []
        for (i, seg) in segs.enumerated() where !seg.fold {
            let afterFold = i > 0
            if afterFold { marks.append(Mark(top: seg.y, minute: seg.a)) }
            var m = (seg.a + 179) / 180 * 180
            while m < seg.b {
                let top = position(m, segs, k)
                if (!afterFold || top - seg.y > 14) && !marks.contains(where: { $0.minute == m }) { marks.append(Mark(top: top, minute: m)) }
                m += 180
            }
        }
        self.marks = marks
    }
}

private struct DayGrid: View {
    let events: [TonightPayload.Event]

    private let gutter: CGFloat = 26
    /// How far an event sitting on top of another is pushed in, so the one under it
    /// still shows its colour bar.
    private let indent: CGFloat = 14

    var body: some View {
        GeometryReader { geo in
            let layout = DayGridLayout(events: events, height: geo.size.height)
            let width = geo.size.width - gutter
            ZStack(alignment: .topLeading) {
                ForEach(Array(layout.marks.enumerated()), id: \.offset) { _, mark in
                    Rectangle()
                        .fill(.primary.opacity(0.10))
                        .frame(width: width, height: 1)
                        .offset(x: gutter, y: mark.top)
                    Text(TonightFormat.hourLabel(minutes: mark.minute))
                        .font(.system(size: 9).monospacedDigit())
                        .foregroundStyle(.secondary)
                        .offset(y: max(0, mark.top - 6))
                }
                ForEach(Array(layout.folds.enumerated()), id: \.offset) { _, fold in
                    FoldBand(minutes: fold.minutes)
                        .frame(width: width, height: DayGridLayout.foldHeight)
                        .offset(x: gutter, y: fold.top)
                }
                ForEach(layout.blocks.sorted { $0.depth < $1.depth }, id: \.index) { block in
                    let columnWidth = width / CGFloat(block.columns)
                    let w = columnWidth - CGFloat(block.depth) * indent - 2
                    EventBlock(event: events[block.index], width: w, height: block.height, onTop: block.depth > 0)
                        .frame(width: w, height: block.height)
                        .offset(x: gutter + CGFloat(block.column) * columnWidth + CGFloat(block.depth) * indent + 1, y: block.top)
                }
            }
        }
    }
}

private struct FoldBand: View {
    let minutes: Int

    var body: some View {
        ZStack {
            VStack {
                Rectangle().fill(.primary.opacity(0.18)).frame(height: 1)
                Spacer(minLength: 0)
                Rectangle().fill(.primary.opacity(0.18)).frame(height: 1)
            }
            Text(TonightFormat.span(minutes: minutes) + " free")
                .font(.system(size: 9))
                .foregroundStyle(.secondary)
        }
    }
}

private struct EventBlock: View {
    let event: TonightPayload.Event
    let width: CGFloat
    let height: CGFloat
    /// Drawn over a longer event.
    let onTop: Bool

    var body: some View {
        let color = TonightFormat.color(event.color)
        let time = TonightFormat.range(start: event.startMinute ?? 0, end: event.endMinute)
        // The time goes under the title once the block is two lines tall, beside it when
        // the block is wide enough, and is left out of a short narrow one.
        let stacked = height >= 26, inline = !stacked && width >= 120
        ZStack(alignment: .topLeading) {
            // Not a solid backing: Clear and Tinted turn that into a white slab over the
            // text. A stronger tint and an outline set it apart from the event under it.
            RoundedRectangle(cornerRadius: 4)
                .fill(color.opacity(onTop ? 0.6 : 0.33))
            if onTop {
                RoundedRectangle(cornerRadius: 4)
                    .strokeBorder(.primary.opacity(0.35), lineWidth: 0.5)
            }
            UnevenRoundedRectangle(topLeadingRadius: 4, bottomLeadingRadius: 4)
                .fill(color)
                .frame(width: 3)
                .widgetAccentable()
            Group {
                if stacked {
                    VStack(alignment: .leading, spacing: 0) {
                        title
                        Text(time).font(.system(size: 9).monospacedDigit()).opacity(0.8).lineLimit(1)
                    }
                } else {
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        title
                        if inline {
                            Text(time).font(.system(size: 9).monospacedDigit()).opacity(0.8).lineLimit(1).fixedSize()
                        }
                    }
                }
            }
            .padding(.leading, 6)
            .padding(.trailing, 3)
        }
        .clipped()
    }

    private var title: some View {
        Text(event.title)
            .font(.system(size: 10, weight: .semibold))
            .lineLimit(1)
    }
}

// MARK: Evening strip

/// Tomorrow's weather and planned session side by side, above the grid. Either is left
/// out when there is nothing to say, and the other takes the width.
private struct EveningStrip: View {
    let payload: TonightPayload

    var body: some View {
        let planned = payload.plannedTomorrow.joined(separator: ", ")
        if payload.weather != nil || !planned.isEmpty {
            HStack(spacing: 8) {
                if let w = payload.weather { box { weather(w) } }
                if !planned.isEmpty {
                    box {
                        VStack(alignment: .leading, spacing: 1) {
                            Text("PLANNED")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(.secondary)
                            Text(planned)
                                .font(.system(size: 13, weight: .semibold))
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                        }
                    }
                    .frame(width: payload.weather == nil ? nil : 92)
                }
            }
            // As tall as the longer side needs, leaving the rest to the grid.
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func weather(_ w: TonightPayload.Weather) -> some View {
        HStack(spacing: 8) {
            Image(systemName: TonightFormat.weatherSymbol(w.word))
                .symbolRenderingMode(.multicolor)
                .font(.system(size: 16))
            if let high = w.highC {
                Text("\(high)°").font(.system(size: 20, weight: .semibold))
            }
            VStack(alignment: .leading, spacing: 0) {
                Text(w.word).font(.system(size: 11)).lineLimit(1)
                Text(TonightFormat.weatherDetail(w))
                    .font(.system(size: 10))
                    .foregroundStyle(.secondary)
                    .lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func box(@ViewBuilder _ content: () -> some View) -> some View {
        content()
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .background(.primary.opacity(0.07), in: RoundedRectangle(cornerRadius: 10))
    }
}

// MARK: Info panel

/// The morning's tiles beside the grid: last night's sleep first, then weather and
/// training. A tile whose data is missing is left out.
private struct InfoPanel: View {
    let payload: TonightPayload
    let now: Date

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let r = payload.recovery, let lines = recoveryLines {
                tile(label: TonightFormat.sleepLabel(rowDate: r.date, now: now), lines: lines)
            }
            if let w = payload.weather { weather(w) }
            if let lines = trainingLines { tile(label: "TRAINING", lines: lines) }
            Spacer(minLength: 0)
        }
    }

    private func weather(_ w: TonightPayload.Weather) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Image(systemName: TonightFormat.weatherSymbol(w.word))
                    .symbolRenderingMode(.multicolor)
                    .font(.system(size: 14))
                if let high = w.highC {
                    Text("\(high)°").font(.system(size: 20, weight: .semibold))
                }
            }
            Text(w.word).font(.system(size: 11)).lineLimit(1).minimumScaleFactor(0.8)
            Text(TonightFormat.weatherDetail(w))
                .font(.system(size: 10))
                .foregroundStyle(.secondary)
                .lineLimit(5)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(8)
        .background(.primary.opacity(0.07), in: RoundedRectangle(cornerRadius: 10))
    }

    private func tile(label: String, lines: (String, String?)) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(label)
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(.secondary)
            Text(lines.0)
                .font(.system(size: 12, weight: .semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            if let second = lines.1 {
                Text(second)
                    .font(.system(size: 10))
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(8)
        .background(.primary.opacity(0.07), in: RoundedRectangle(cornerRadius: 10))
    }

    /// "G1 planned" over "Maintaining · ACWR 1.0", or the status alone on a day with
    /// nothing planned. Sessions still left this week follow when there are more than
    /// the planned ones (which are a subset of them).
    private var trainingLines: (String, String?)? {
        let planned = payload.plannedTomorrow
        let label = payload.status.map { StatusStyle.forCode($0.code).label }
        let acwr = payload.status?.acwrRatio.map { "ACWR " + String(format: "%.1f", $0) }
        var detail = [String]()
        let main: String
        if !planned.isEmpty {
            main = planned.joined(separator: ", ") + " planned"
            detail += [label, acwr].compactMap { $0 }
        } else if let label {
            // The tile is too narrow for "Productive · ACWR 1.1" on one line.
            main = label
            if let acwr { detail.append(acwr) }
        } else if let week = payload.week, !week.left.isEmpty {
            return (week.leftText, nil)
        } else {
            return nil
        }
        if let week = payload.week, !week.left.isEmpty, week.left.count > planned.count { detail.append(week.leftText) }
        return (main, detail.isEmpty ? nil : detail.joined(separator: " · "))
    }

    /// "7h 31m · 92" over "HRV 82 · avg 79".
    private var recoveryLines: (String, String?)? {
        guard let r = payload.recovery else { return nil }
        let main = [r.sleepSeconds.map { TonightFormat.duration(seconds: $0) }, r.sleepScore.map(String.init)]
            .compactMap { $0 }.joined(separator: " · ")
        let hrv = r.hrvLastNight.map { hrv in r.hrvWeeklyAvg.map { "HRV \(hrv) · avg \($0)" } ?? "HRV \(hrv)" }
        if main.isEmpty { return hrv.map { ($0, nil) } }
        return (main, hrv)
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
