import BackgroundTasks
import SwiftUI

@main
struct EreborApp: App {
    @State private var store = Store()
    @Environment(\.scenePhase) private var phase
    private static let refresh = "samuelviviani.erebor.refresh"

    var body: some Scene {
        WindowGroup {
            Shell()
                .environment(store)
                .preferredColorScheme(.dark)
                .tint(.sky)
        }
        .onChange(of: phase, initial: true) {
            switch phase {
            case .active: store.start()
            case .background: leave()
            default: break
            }
        }
        .backgroundTask(.appRefresh(Self.refresh)) {
            await Self.schedule()
            await store.checkInBackground()
        }
    }

    private func leave() {
        Self.schedule()
        // A few seconds more, so a command just sent gets there before the connections go.
        let task = UIApplication.shared.beginBackgroundTask()
        Task {
            for _ in 0..<20 where !store.busy.isEmpty { try? await Task.sleep(for: .milliseconds(250)) }
            if UIApplication.shared.applicationState == .background { await store.stop() }
            UIApplication.shared.endBackgroundTask(task)
        }
    }

    private static func schedule() {
        let request = BGAppRefreshTaskRequest(identifier: refresh)
        request.earliestBeginDate = .now.addingTimeInterval(20 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }
}

enum Place { case computers, earnings }

/// The two places, and the bar that floats over them.
struct Shell: View {
    @Environment(Store.self) private var store
    @State private var place = Place.computers
    @State private var path: [String] = []
    @State private var asking = false
    @Namespace private var bar

    var body: some View {
        @Bindable var store = store
        ZStack(alignment: .bottom) {
            ZStack {
                HomeView(path: $path)
                    .opacity(place == .computers ? 1 : 0)
                    .accessibilityHidden(place != .computers)
                    .allowsHitTesting(place == .computers)
                EarningsView(shown: place == .earnings)
                    .opacity(place == .earnings ? 1 : 0)
                    .accessibilityHidden(place != .earnings)
                    .allowsHitTesting(place == .earnings)
            }
            if path.isEmpty, store.ready, !store.rows.isEmpty {
                floating.transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .background(Color.ground)
        .animation(.smooth(duration: 0.3), value: place)
        .animation(.smooth(duration: 0.3), value: path.isEmpty)
        .sensoryFeedback(.selection, trigger: place)
        .alert(
            "Something went wrong", isPresented: .constant(store.failure != nil),
            presenting: store.failure
        ) { _ in
            Button("OK") { store.failure = nil }
        } message: {
            Text($0)
        }
    }

    private var floating: some View {
        HStack {
            HStack(spacing: 0) {
                tab(.computers, "Computers", "desktopcomputer")
                tab(.earnings, "Earnings", "chart.bar.fill")
            }
            .padding(4)
            .glassEffect(.regular.interactive(), in: .capsule)
            Spacer(minLength: 10)
            if place == .computers, store.rows.count > 1 { everyone }
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 2)
    }

    private func tab(_ to: Place, _ title: LocalizedStringKey, _ icon: String) -> some View {
        Button {
            place = to
        } label: {
            VStack(spacing: 3) {
                Image(systemName: icon).font(.system(size: 19, weight: .medium))
                    .foregroundStyle(place == to ? Color.sky : Color.fg)
                    .frame(height: 23)
                Text(title).font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.fg)
            }
            .frame(width: 100, height: 56)
            .background {
                if place == to {
                    Capsule().fill(Color.raised.opacity(0.85)).matchedGeometryEffect(id: "tab", in: bar)
                }
            }
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(place == to ? .isSelected : [])
    }

    private var everyone: some View {
        let reachable = store.days.filter(\.reachable)
        let on = reachable.contains(where: \.isOn)
        let ids = reachable.filter { $0.isOn == on }.map(\.id)
        return Button {
            if on { asking = true } else { Task { await store.power(ids, on: true) } }
        } label: {
            HStack(spacing: 9) {
                RunGlyph(on: on, busy: !store.busy.isEmpty, size: 16)
                Text(on ? "Stop all" : "Start all").font(.system(size: 16, weight: .semibold))
                    .lineLimit(1).minimumScaleFactor(0.8)
            }
            .foregroundStyle(Color.fg)
            .padding(.horizontal, 20)
            .frame(height: 64)
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .glassEffect(.regular.interactive(), in: .capsule)
        .overlay(alignment: .top) { SnowCap().frame(height: 13).padding(.horizontal, 24).offset(y: -7) }
        .disabled(ids.isEmpty || !store.busy.isEmpty)
        .confirmationDialog("Stop every computer?", isPresented: $asking, titleVisibility: .visible) {
            Button("Stop all", role: .destructive) { Task { await store.power(ids, on: false) } }
        }
    }
}

/// Play or stop, or the wait in between.
struct RunGlyph: View {
    let on: Bool
    var busy = false
    var size: CGFloat = 18

    var body: some View {
        ZStack {
            if busy {
                ProgressView().controlSize(.small).tint(.fg)
            } else {
                Image(systemName: on ? "stop.fill" : "play.fill")
                    .font(.system(size: size, weight: .semibold))
                    .contentTransition(.symbolEffect(.replace))
            }
        }
        .frame(width: size + 4, height: size + 4)
    }
}

/// Snow on the buttons, from 1 December to 6 January, as on the desktop.
struct SnowCap: View {
    private static let shape = Path(
        svg: "M0 8C6 4 14 2.5 26 3 60 1 90 3.5 120 2 150 .8 178 2 188 4 194 5 198 6.5 200 8 198 10 194 9 190 9.5 185 10 184 13 179 13 174 13 174 9.5 168 9.5 155 9.5 150 9.3 140 9.5 134 9.6 134 15 128 15 122 15 122 9.6 116 9.5 100 9.3 85 9.6 72 9.5 66 9.5 66 12.5 61 12.5 56 12.5 56 9.5 50 9.5 38 9.3 34 9.5 30 9.6 25 9.7 24 14 19 14 14 14 14 10 10 9.6 6 9.4 2 10 0 8Z")

    var body: some View {
        let today = Calendar.current.dateComponents([.month, .day], from: .now)
        if today.month == 12 || (today.month == 1 && (today.day ?? 9) <= 6) {
            GeometryReader { box in
                Self.shape
                    .applying(.init(scaleX: box.size.width / 200, y: box.size.height / 16))
                    .fill(.white)
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }
}

extension View {
    /// The rounded panel everything sits on.
    func panel(_ radius: CGFloat = 26) -> some View {
        background(Color.card, in: .rect(cornerRadius: radius, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(Color.hairline)
            }
    }
}

/// Text sizes from the design, growing with the person's setting as far as the lines allow.
func size(_ points: CGFloat, _ weight: Font.Weight = .regular) -> Font {
    .system(size: min(points * 1.2, UIFontMetrics.default.scaledValue(for: points)), weight: weight)
}

/// "13:30" on the line of now.
struct NowPill: View {
    let now: Date
    var body: some View {
        Text(now, format: .dateTime.hour().minute())
            .font(.system(size: 14, weight: .bold)).monospacedDigit()
            .foregroundStyle(.white)
            .fixedSize()
            .padding(.horizontal, 11).frame(height: 26)
            .background(Color.blue, in: .capsule)
    }
}
