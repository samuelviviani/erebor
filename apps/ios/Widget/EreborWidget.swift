import ActivityKit
import SwiftUI
import WidgetKit

@main
struct EreborWidgets: WidgetBundle {
    var body: some Widget {
        TodayWidget()
        PauseActivity()
    }
}

struct Entry: TimelineEntry {
    var date: Date
    var day: Snapshot?
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry {
        Entry(
            date: .now,
            day: Snapshot(
                date: .now, today: "+€0.88", working: 1, computers: 3,
                lanes: [
                    [Lane(start: 0, end: 0.55)],
                    [Lane(start: 0, end: 0.31), Lane(start: 0.375, end: 0.52)],
                    [Lane(start: 0.23, end: 0.56)],
                ]))
    }

    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : entry())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        // The app reloads it whenever it has news; at midnight the day starts empty.
        let tomorrow = Calendar.current.startOfDay(for: .now).addingTimeInterval(86_400 + 60)
        completion(Timeline(entries: [entry()], policy: .after(tomorrow)))
    }

    /// Yesterday's figures are not today's.
    private func entry() -> Entry {
        let day = Snapshot.load().flatMap { Calendar.current.isDateInToday($0.date) ? $0 : nil }
        return Entry(date: .now, day: day)
    }
}

struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "today", provider: Provider()) { entry in
            TodayView(day: entry.day).containerBackground(.clear, for: .widget)
        }
        .configurationDisplayName("Today")
        .description("What today leaves, and who is working.")
        .supportedFamilies([.accessoryRectangular, .accessoryCircular, .accessoryInline])
    }
}

struct TodayView: View {
    @Environment(\.widgetFamily) private var family
    let day: Snapshot?

    var body: some View {
        switch family {
        case .accessoryCircular:
            Gauge(value: Double(day?.working ?? 0), in: 0...Double(max(1, day?.computers ?? 1))) {
                Image(systemName: "desktopcomputer")
            } currentValueLabel: {
                Text(verbatim: day.map { "\($0.working)/\($0.computers)" } ?? "–")
            }
            .gaugeStyle(.accessoryCircularCapacity)
            .accessibilityLabel("\(day?.working ?? 0) of \(day?.computers ?? 0) working")
        case .accessoryInline:
            Label(day?.today ?? "–", systemImage: "desktopcomputer")
        default:
            VStack(spacing: 5) {
                HStack(alignment: .firstTextBaseline) {
                    Text("Today").font(.system(size: 14, weight: .semibold))
                    Spacer()
                    Text(day?.today ?? "–")
                        .font(.system(size: 23, weight: .bold)).monospacedDigit()
                        .lineLimit(1).minimumScaleFactor(0.6)
                }
                ForEach(Array((day?.lanes ?? [[]]).prefix(3).enumerated()), id: \.offset) { _, lane in
                    Stretches(lanes: lane, radius: 4).frame(maxHeight: 9)
                }
            }
            .widgetAccentable()
        }
    }
}

private struct Stretches: View {
    let lanes: [Lane]
    let radius: CGFloat

    var body: some View {
        GeometryReader { box in
            RoundedRectangle(cornerRadius: radius).fill(.white.opacity(0.22))
            ForEach(lanes, id: \.self) { lane in
                RoundedRectangle(cornerRadius: radius).fill(.white)
                    .frame(width: max(2, (lane.end - lane.start) * box.size.width))
                    .offset(x: lane.start * box.size.width)
            }
        }
    }
}

// MARK: - The pause

struct PauseActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: PauseAttributes.self) { context in
            PauseCard(pause: context.attributes, ends: context.state.ends, over: context.isStale)
                .activityBackgroundTint(.ground)
                .activitySystemActionForegroundColor(.fg)
        } dynamicIsland: { context in
            let (pause, ends) = (context.attributes, context.state.ends)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 10) {
                        CoinIcon(id: pause.coin, size: 36)
                        VStack(alignment: .leading, spacing: 0) {
                            Text(pause.name).font(.system(size: 14)).foregroundStyle(Color.soft).lineLimit(1)
                            Countdown(ends: ends, size: 28)
                        }
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    ResumeButton(device: pause.device).frame(maxHeight: .infinity)
                }
            } compactLeading: {
                CoinIcon(id: pause.coin, size: 22)
            } compactTrailing: {
                Countdown(ends: ends, size: 14).frame(maxWidth: 58)
            } minimal: {
                Image(systemName: "pause.fill").foregroundStyle(Color.sky)
            }
        }
    }
}

private struct Countdown: View {
    let ends: Date
    let size: CGFloat

    var body: some View {
        Text(timerInterval: min(Date.now, ends)...ends, countsDown: true)
            .font(.system(size: size, weight: .bold)).monospacedDigit()
            .foregroundStyle(Color.fg)
            .lineLimit(1).minimumScaleFactor(0.6)
    }
}

private struct ResumeButton: View {
    let device: String

    var body: some View {
        Button(intent: ResumeIntent(device: device)) {
            Label("Resume", systemImage: "play.fill")
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(.white)
                .padding(.horizontal, 18).frame(height: 48)
                .background(Color.blue, in: .capsule)
        }
        .buttonStyle(.plain)
    }
}

private struct PauseCard: View {
    let pause: PauseAttributes
    let ends: Date
    /// The pause is finished; the app hasn't been able to say so yet.
    let over: Bool

    var body: some View {
        VStack(spacing: 14) {
            HStack {
                VStack(alignment: .leading, spacing: 0) {
                    Text(over ? "\(pause.name), back to work" : "\(pause.name), paused")
                        .font(.system(size: 15)).foregroundStyle(Color.soft).lineLimit(1)
                    if over {
                        Text(ends, style: .time)
                            .font(.system(size: 46, weight: .bold)).foregroundStyle(Color.fg)
                    } else {
                        Countdown(ends: ends, size: 46)
                    }
                }
                Spacer()
                if !over { ResumeButton(device: pause.device) }
            }
            GeometryReader { box in
                let width = box.size.width
                let today = Calendar.current.isDate(ends, inSameDayAs: pause.began)
                RoundedRectangle(cornerRadius: 14).fill(Color.track)
                if today {
                    UnevenRoundedRectangle(
                        topLeadingRadius: 4, bottomLeadingRadius: 4, bottomTrailingRadius: 14,
                        topTrailingRadius: 14
                    )
                    .fill(Coin.ahead(pause.coin))
                    .frame(width: (1 - dayFraction(ends)) * width)
                    .offset(x: dayFraction(ends) * width)
                }
                ForEach(pause.mined, id: \.self) { lane in
                    RoundedRectangle(cornerRadius: 10).fill(Coin.color(pause.coin))
                        .frame(width: max(3, (lane.end - lane.start) * width))
                        .offset(x: lane.start * width)
                }
                Capsule().fill(Color.blue).frame(width: 3, height: 54)
                    .offset(x: dayFraction(pause.began) * width - 1.5, y: -4)
            }
            .frame(height: 46)
            .overlay(alignment: .trailing) {
                (Calendar.current.isDate(ends, inSameDayAs: pause.began)
                    ? Text("from \(ends, style: .time)") : Text("tomorrow at \(ends, style: .time)"))
                    .font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.fg)
                    .shadow(color: .ground, radius: 3)
                    .padding(.trailing, 13)
            }
        }
        .padding(18)
    }
}
