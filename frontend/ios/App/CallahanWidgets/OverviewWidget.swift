import SwiftUI
import WidgetKit

/// Training status, the week, distance and load in one medium widget.
///
/// It reuses the two existing providers' fetch-and-cache logic (`TrainingStatusProvider.load`,
/// `WeekProvider.load`), so each half keeps its own stale / offline handling and a
/// failure in one never blanks the other. The left panel is the status colour (a
/// full-colour image under Clear and Tinted, as in the Training Status widget); the
/// right side is a one-row week, the distance and load figures, and a same-day
/// comparison with last week. Meaning is carried by shape, not colour, on the right.

// MARK: - Timeline

struct OverviewEntry: TimelineEntry {
    let date: Date
    let status: TrainingStatusState
    let week: WeekState
}

struct OverviewProvider: TimelineProvider {

    func placeholder(in context: Context) -> OverviewEntry {
        // Dated today so the gallery does not show it as stale or out of date.
        let now = Date()
        let day = isoDay(now.addingTimeInterval(-3 * 3600))
        let status = TrainingStatusPayload(
            date: day, code: 7, acwrRatio: 1.1, acuteLoad: 310, chronicLoad: 282,
            trend: TrainingStatusPayload.overviewSample.trend)
        var week = WeekPayload.overviewSample
        week = WeekPayload(
            weekStart: week.weekStart, trainingDay: day, gym: week.gym, field: week.field,
            left: week.left, days: week.days, distance: week.distance)
        return OverviewEntry(date: now, status: .ok(status, fetchFailed: false), week: .ok(week, fetchFailed: false))
    }

    func getSnapshot(in context: Context, completion: @escaping (OverviewEntry) -> Void) {
        completion(placeholder(in: context))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<OverviewEntry>) -> Void) {
        Task {
            let now = Date()
            async let loadedStatus = TrainingStatusProvider.load()
            async let loadedWeek = WeekProvider.load()
            let (status, statusNext) = await loadedStatus
            let (week, weekNext) = await loadedWeek

            let entry = OverviewEntry(date: now, status: status, week: week)
            completion(Timeline(entries: [entry], policy: .after(now.addingTimeInterval(min(statusNext, weekNext)))))
        }
    }
}

// MARK: - Sample data

extension TrainingStatusPayload {
    static let overviewSample = TrainingStatusPayload(
        date: "2026-09-30", code: 7, acwrRatio: 1.1, acuteLoad: 310, chronicLoad: 282,
        trend: [0.8, 0.85, 0.82, 0.95, 0.93, 1.05, 1.1])
}

extension WeekPayload {
    /// The Wednesday sample with distance filled in.
    static let overviewSample: WeekPayload = {
        var payload = WeekPayload.sample
        payload.distance = Distance(
            weekKm: 18.4,
            lastWeekKm: 22.7,
            days: [
                .init(dayOfWeek: 0, km: 3.0, lastWeekKm: 2.5),
                .init(dayOfWeek: 1, km: 9.2, lastWeekKm: 7.0),
                .init(dayOfWeek: 2, km: 6.2, lastWeekKm: 5.8),
                .init(dayOfWeek: 3, km: nil, lastWeekKm: nil),
                .init(dayOfWeek: 4, km: nil, lastWeekKm: nil),
                .init(dayOfWeek: 5, km: nil, lastWeekKm: nil),
                .init(dayOfWeek: 6, km: nil, lastWeekKm: 7.4),
            ])
        return payload
    }()
}

// MARK: - Derived text

private func isoDay(_ date: Date) -> String {
    let f = DateFormatter()
    f.calendar = Calendar(identifier: .gregorian)
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyy-MM-dd"
    return f.string(from: date)
}

private let dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

private func dayName(_ index: Int) -> String {
    dayNames.indices.contains(index) ? dayNames[index] : ""
}

private func km(_ value: Double) -> String { String(format: "%.1f", value) }

private extension WeekPayload {

    /// The next program session: today's or a later day's planned chip, else the
    /// oldest overdue one, else what the server says is left.
    func nextText(todayIndex: Int?) -> String {
        if left.isEmpty { return "Week done" }
        let planned = days.flatMap { day in
            day.chips.filter { $0.plan == "Planned" }.map { (day: day.dayOfWeek, short: $0.short) }
        }
        let today = todayIndex ?? 0
        if let next = planned.filter({ $0.day >= today }).min(by: { $0.day < $1.day }) {
            return "Next: \(next.short) \(next.day == today ? "today" : dayName(next.day))"
        }
        if let overdue = days.flatMap({ $0.chips }).first(where: { $0.isOverdue }) {
            return "Overdue: \(overdue.short)"
        }
        return "Left: " + (left.first ?? "")
    }

    /// This week's distance minus last week's up to the same weekday: comparing a
    /// part-week with a whole one would always read as a drop.
    func distanceDelta(todayIndex: Int?) -> Double? {
        guard let distance, let today = todayIndex else { return nil }
        let lastToDate = distance.days.filter { $0.dayOfWeek <= today }.reduce(0) { $0 + ($1.lastWeekKm ?? 0) }
        return distance.weekKm - lastToDate
    }
}

// MARK: - Views

struct OverviewWidgetView: View {
    let entry: OverviewEntry

    var body: some View {
        HStack(spacing: 0) {
            Link(destination: DeepLink.wellness) {
                StatusPanel(state: entry.status, now: entry.date)
                    .frame(width: 100)
                    .frame(maxHeight: .infinity)
            }
            Link(destination: DeepLink.workouts) {
                WeekSide(week: entry.week, status: entry.status, now: entry.date)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
        .containerBackground(.fill.tertiary, for: .widget)
    }
}

private extension Color {
    func darkened(to factor: CGFloat) -> Color {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        UIColor(self).getRed(&r, green: &g, blue: &b, alpha: &a)
        return Color(red: r * factor, green: g * factor, blue: b * factor)
    }
}

private extension Image {
    /// A flat colour as a resizable image, so it can opt out of the Tinted / Clear
    /// recolouring the way the status bar in the Training Status widget does.
    static func flatSwatch(_ color: Color) -> Image {
        let size = CGSize(width: 8, height: 8)
        let rendered = UIGraphicsImageRenderer(size: size).image { _ in
            UIColor(color).setFill()
            UIBezierPath(rect: CGRect(origin: .zero, size: size)).fill()
        }
        return Image(uiImage: rendered.withRenderingMode(.alwaysOriginal))
    }
}

private struct StatusPanel: View {
    @Environment(\.widgetRenderingMode) private var renderingMode
    let state: TrainingStatusState
    let now: Date

    var body: some View {
        switch state {
        case let .ok(payload, fetchFailed):
            panel(payload, fetchFailed: fetchFailed)
        case .noData:
            plain("No status", "Nothing in 14 days")
        case .notConfigured:
            plain("Not configured", "Add the widget key")
        case let .error(message):
            plain("Status", message)
        }
    }

    private func panel(_ payload: TrainingStatusPayload, fetchFailed: Bool) -> some View {
        let style = StatusStyle.forCode(payload.code)
        let colorful = renderingMode == .fullColor
        // Under Clear and Tinted the system recolours all text to one light tint, even
        // text given an explicit colour, so the panel there is a darker shade for the
        // light statuses (yellow, grey) and the text stays light on it.
        let ink: Color = colorful ? (style.darkText ? .black : .white) : .white
        let stale = (ageInDays(of: payload.date, now: now) ?? 0) >= staleAfterDays

        let footer: String
        if stale {
            footer = relativeDay(payload.date, now: now)
        } else if fetchFailed {
            footer = "Offline"
        } else if let acwr = payload.acwrRatio {
            footer = "ACWR " + String(format: "%.1f", acwr)
        } else {
            footer = relativeDay(payload.date, now: now)
        }

        return VStack(alignment: .leading, spacing: 4) {
            Text("STATUS")
                .font(.caption2.weight(.semibold))
                .opacity(0.8)
            Spacer(minLength: 0)
            Text(style.label)
                .font(.system(size: 17, weight: .bold))
                .minimumScaleFactor(0.6)
                .lineLimit(1)
                .widgetAccentable()
            if let trend = payload.trend, trend.count > 1 {
                Sparkline(values: trend)
                    .frame(height: 18)
            }
            Spacer(minLength: 0)
            HStack(spacing: 3) {
                if stale || fetchFailed {
                    Image(systemName: "clock.badge.exclamationmark")
                }
                Text(footer).lineLimit(1).minimumScaleFactor(0.8)
            }
            .font(.caption2.weight(.medium))
        }
        .foregroundStyle(ink)
        .padding(.leading, 16)
        .padding(.trailing, 8)
        .padding(.vertical, 14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .background {
            Group {
                if colorful {
                    style.color
                } else {
                    Image.flatSwatch(style.darkText ? style.color.darkened(to: 0.62) : style.color)
                        .resizable().keepsFullColor()
                }
            }
            .opacity(stale ? 0.5 : 1)
        }
    }

    private func plain(_ title: String, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("STATUS").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
            Spacer(minLength: 0)
            Text(title).font(.subheadline.weight(.semibold))
            Text(detail).font(.caption2).foregroundStyle(.secondary)
        }
        .padding(.leading, 16)
        .padding(.trailing, 8)
        .padding(.vertical, 14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}

/// The recent ACWR values as a line, oldest first, ending in a dot.
private struct Sparkline: View {
    let values: [Double]

    var body: some View {
        GeometryReader { geo in
            let lo = values.min() ?? 0
            let span = max((values.max() ?? 1) - lo, 0.0001)
            let step = geo.size.width / CGFloat(max(values.count - 1, 1))
            let points = values.enumerated().map { index, value in
                CGPoint(x: step * CGFloat(index), y: geo.size.height * (1 - CGFloat((value - lo) / span)))
            }
            ZStack {
                Path { path in
                    guard let first = points.first else { return }
                    path.move(to: first)
                    points.dropFirst().forEach { path.addLine(to: $0) }
                }
                .stroke(style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                if let last = points.last {
                    Circle().frame(width: 5, height: 5).position(last)
                }
            }
        }
    }
}

private struct WeekSide: View {
    let week: WeekState
    let status: TrainingStatusState
    let now: Date

    var body: some View {
        switch week {
        case let .ok(payload, fetchFailed):
            content(payload, fetchFailed: fetchFailed)
        case .notConfigured:
            message("Not configured", "Add the widget key and rebuild")
        case let .error(text):
            message("This week", text)
        }
    }

    private func content(_ payload: WeekPayload, fetchFailed: Bool) -> some View {
        let todayIndex = weekdayIndex(of: payload.trainingDay)
        let outdated = isOutdated(payload, now: now)

        return VStack(alignment: .leading, spacing: 6) {
            WeekRow(days: payload.days, todayIndex: todayIndex)
            Divider()
            HStack(alignment: .top, spacing: 10) {
                distanceBlock(payload, todayIndex: todayIndex)
                    .frame(maxWidth: .infinity, alignment: .leading)
                loadBlock(payload, todayIndex: todayIndex)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            Spacer(minLength: 0)
            comparison(payload, todayIndex: todayIndex, fetchFailed: fetchFailed || outdated)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 12)
        .opacity(outdated ? 0.55 : 1)
    }

    private func distanceBlock(_ payload: WeekPayload, todayIndex: Int?) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Distance").font(.caption2)
            if let distance = payload.distance {
                Text("\(km(distance.weekKm)) km")
                    .font(.system(size: 16, weight: .semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                if let delta = payload.distanceDelta(todayIndex: todayIndex) {
                    HStack(spacing: 2) {
                        Image(systemName: delta >= 0 ? "arrow.up.right" : "arrow.down.right")
                        Text("\(km(abs(delta))) vs last wk")
                    }
                    .font(.caption2)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                }
            } else {
                Text("—").font(.system(size: 16, weight: .semibold))
            }
        }
    }

    private func loadBlock(_ payload: WeekPayload, todayIndex: Int?) -> some View {
        var load = "—"
        if case let .ok(status, _) = status, let acute = status.acuteLoad, let chronic = status.chronicLoad {
            load = "\(acute) / \(chronic)"
        }
        return VStack(alignment: .leading, spacing: 0) {
            Text("Load 7d / 28d").font(.caption2)
            Text(load)
                .font(.system(size: 16, weight: .semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            Text(payload.nextText(todayIndex: todayIndex))
                .font(.caption2)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
    }

    /// Last session's distance against the same weekday last week, and the day
    /// coming up with last week's number to beat.
    @ViewBuilder private func comparison(_ payload: WeekPayload, todayIndex: Int?, fetchFailed: Bool) -> some View {
        let today = todayIndex ?? 0
        let days = payload.distance?.days ?? []
        let recent = days.filter { $0.dayOfWeek <= today && ($0.km ?? 0) > 0 }.max(by: { $0.dayOfWeek < $1.dayOfWeek })
        let upcoming = days.filter { $0.dayOfWeek > today && ($0.lastWeekKm ?? 0) > 0 }.min(by: { $0.dayOfWeek < $1.dayOfWeek })

        HStack(spacing: 6) {
            if let recent, let value = recent.km {
                HStack(spacing: 3) {
                    Text("\(dayName(recent.dayOfWeek)) \(km(value))")
                        .fontWeight(.semibold)
                    if let last = recent.lastWeekKm {
                        let delta = value - last
                        Image(systemName: delta >= 0 ? "arrow.up.right" : "arrow.down.right")
                        Text(km(abs(delta)))
                    }
                }
            }
            Spacer(minLength: 4)
            if fetchFailed {
                Image(systemName: "clock.badge.exclamationmark")
            } else if let upcoming, let last = upcoming.lastWeekKm {
                Text("\(dayName(upcoming.dayOfWeek)) last wk \(km(last))")
            }
        }
        .font(.caption2)
        .lineLimit(1)
        .minimumScaleFactor(0.8)
    }

    private func message(_ title: String, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("THIS WEEK").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
            Spacer(minLength: 0)
            Text(title).font(.headline)
            Text(detail).font(.caption).foregroundStyle(.secondary)
        }
        .padding(14)
    }
}

/// Seven days, Monday first. A filled dot is a session that counted, a ring one
/// that was logged but did not, a dashed ring one still to do, crossed out once
/// its day has passed. Today has a faint highlight.
private struct WeekRow: View {
    let days: [WeekPayload.Day]
    let todayIndex: Int?

    private static let initials = ["M", "T", "W", "T", "F", "S", "S"]

    var body: some View {
        HStack(alignment: .top, spacing: 2) {
            ForEach(days, id: \.dayOfWeek) { day in
                VStack(spacing: 3) {
                    Text(Self.initials.indices.contains(day.dayOfWeek) ? Self.initials[day.dayOfWeek] : "")
                        .font(.system(size: 11, weight: .semibold))
                    ForEach(Array(day.chips.prefix(2).enumerated()), id: \.offset) { _, chip in
                        Dot(chip: chip)
                    }
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 2)
                .background {
                    if day.dayOfWeek == todayIndex {
                        RoundedRectangle(cornerRadius: 8).fill(Color.primary.opacity(0.14))
                    }
                }
            }
        }
    }
}

private struct Dot: View {
    let chip: WeekPayload.Chip

    var body: some View {
        Group {
            if chip.isPlanned {
                Circle()
                    .strokeBorder(Color.primary, style: StrokeStyle(lineWidth: 1.5, dash: [2.5, 2]))
                    .overlay {
                        if chip.isOverdue {
                            Capsule().frame(width: 13, height: 1.5).rotationEffect(.degrees(-45))
                        }
                    }
            } else if chip.counted {
                Circle().fill(Color.primary)
            } else {
                Circle().strokeBorder(Color.primary, lineWidth: 1.5)
            }
        }
        .frame(width: 11, height: 11)
    }
}

// MARK: - Widget

struct OverviewWidget: Widget {
    let kind = "OverviewWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: OverviewProvider()) { entry in
            OverviewWidgetView(entry: entry)
        }
        .configurationDisplayName("Training overview")
        .description("Training status, the week, distance and load in one.")
        .supportedFamilies([.systemMedium])
        .contentMarginsDisabled()
    }
}

private let previewNow = Calendar.current.date(from: DateComponents(year: 2026, month: 9, day: 30, hour: 12)) ?? .now

#Preview("Medium", as: .systemMedium) {
    OverviewWidget()
} timeline: {
    OverviewEntry(date: previewNow, status: .ok(.overviewSample, fetchFailed: false), week: .ok(.overviewSample, fetchFailed: false))
    OverviewEntry(
        date: previewNow,
        status: .ok(.init(date: "2026-09-30", code: 3, acwrRatio: 1.7, acuteLoad: 431, chronicLoad: 245,
                          trend: [1.0, 1.2, 1.3, 1.5, 1.4, 1.6, 1.7]), fetchFailed: false),
        week: .ok(.overviewSample, fetchFailed: false))
    OverviewEntry(date: previewNow, status: .noData, week: .notConfigured)
}
