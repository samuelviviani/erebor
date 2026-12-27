import SwiftUI

/// One computer: its day, its sensors, and what is chosen day by day.
struct ComputerView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let id: String
    @State private var samples: [Readings.Sample] = []
    @State private var coins: [CoinOption] = []
    @State private var pausing = false
    @State private var settings = false
    @State private var overriding = false
    /// A change that restarts the miner, waiting for a yes.
    @State private var restart: Restart?

    private struct Restart {
        let name: String
        let change: (inout Config) -> Void
    }

    var body: some View {
        if let day = store.day(id) {
            ScrollView {
                VStack(spacing: 12) {
                    Today(day: day, now: store.now).padding(.top, 20)
                    if let problem = problem(day) {
                        Text(problem).font(size(15)).foregroundStyle(Color.bad)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8)
                    }
                    if day.reachable || day.state == .connecting {
                        Sensors(day: day, samples: samples)
                        if day.config != nil {
                            power(day)
                            rules(day)
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.bottom, 96)
            }
            .background(Color.ground)
            .overlay(alignment: .bottom) {
                actions(day).padding(.horizontal, 20).padding(.bottom, 2)
            }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(day.row.name).font(.system(size: 22, weight: .bold)).tracking(-0.6)
                            .foregroundStyle(Color.fg)
                        Text(day.row.chip).font(.system(size: 13)).foregroundStyle(Color.dim)
                    }
                    .lineLimit(1).frame(width: 260, alignment: .leading)
                }
                .sharedBackgroundVisibility(.hidden)
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Settings", systemImage: "slider.horizontal.3") { settings = true }
                }
            }
            .toolbarTitleDisplayMode(.inline)
            .tint(Color.fg)
            .task(id: day.row.online) { if day.row.online { await follow() } }
            .sheet(isPresented: $pausing) { PauseSheet(day: day) }
            .sheet(isPresented: $settings) { SettingsView(id: id) { dismiss() } }
            .confirmationDialog(
                "Switch to \(restart?.name ?? "")?",
                isPresented: Binding { restart != nil } set: { if !$0 { restart = nil } },
                titleVisibility: .visible, presenting: restart
            ) { r in
                Button("Switch") { store.edit(id, r.change) }
            } message: { _ in
                Text("The miner restarts: it stops for a few seconds and nothing already earned is lost.")
            }
        } else {
            Color.ground.onAppear { dismiss() }
        }
    }

    private func follow() async {
        coins = (try? await Core.engine(id, "coin_options", as: [CoinOption].self)) ?? coins
        while !Task.isCancelled {
            await store.loadStatus(id)
            if let r = try? await Core.engine(id, "readings", as: Readings.self) { samples = r.readings }
            try? await Task.sleep(for: .seconds(2))
        }
    }

    private func problem(_ day: Day) -> String? {
        switch day.state {
        case .unreachable:
            return desktopText(day.row.conn == "unauthorized" ? "fleet.unauthorized.help" : "day.checkIt")
        case .failed:
            return day.status?.error.map { CoreError(code: $0).localizedDescription }
        case .stopped:
            return day.status?.startBlocker.map { CoreError(code: $0).localizedDescription }
        default: return day.issueText
        }
    }

    // MARK: - How hard

    private func power(_ day: Day) -> some View {
        let gpu = day.status?.coin.device != "cpu"
        let preset = gpu ? day.config?.performance.gpuPreset ?? "performance" : day.config?.performance.preset
        return HStack(spacing: 3) {
            mode(day, gpu, preset, "eco", "Eco", "leaf", Color(hex: 0x86cfa4))
            mode(day, gpu, preset, "balanced", "Balanced", "gauge.with.dots.needle.50percent", .sky)
            mode(day, gpu, preset, "performance", "Maximum", "flame", Color(hex: 0xff9452))
        }
        .padding(4)
        .panel()
        .sensoryFeedback(.selection, trigger: preset)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Power")
    }

    private func mode(
        _ day: Day, _ gpu: Bool, _ picked: String?, _ preset: String, _ name: LocalizedStringResource,
        _ icon: String, _ tint: Color
    ) -> some View {
        let on = picked == preset
        return Button {
            guard !on, let config = day.config else { return }
            let change: (inout Config) -> Void = {
                if gpu { $0.performance.gpuPreset = preset } else { $0.performance.preset = preset }
            }
            var next = config
            change(&next)
            // The same share launches the miner the same way: nothing restarts.
            if day.state == .running, next.share(gpu: gpu) != config.share(gpu: gpu) {
                restart = Restart(name: String(localized: name), change: change)
            } else {
                store.edit(id, change)
            }
        } label: {
            VStack(spacing: 6) {
                Image(systemName: icon).font(.system(size: 22, weight: .medium))
                    .symbolVariant(on ? .fill : .none)
                    .foregroundStyle(on ? tint : .dim).frame(height: 26)
                Text(name).font(size(15, .semibold)).foregroundStyle(on ? .white : Color.soft)
                    .lineLimit(1).minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity).frame(height: 74)
            .background(on ? Color.raised : .clear, in: .rect(cornerRadius: 22, style: .continuous))
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(!day.reachable)
        .animation(.smooth(duration: 0.25), value: on)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    // MARK: - What, and when

    @ViewBuilder private func rules(_ day: Day) -> some View {
        let config = day.config!
        VStack(spacing: 0) {
            coin(day, config)
            rule(
                "When you're not using it", "cursorarrow.slash",
                on: config.performance.idleMinutes != nil, off: "Even while you use it",
                toggle: { on in store.edit(id) { $0.performance.idleMinutes = on ? 5 : nil } }
            ) {
                Picker(
                    "After", selection: Binding {
                        config.performance.idleMinutes ?? 5
                    } set: { m in
                        store.edit(id) { $0.performance.idleMinutes = m }
                    }
                ) {
                    ForEach(choices([1, 2, 5, 10, 15, 20, 30, 60, 120], config.performance.idleMinutes), id: \.self) {
                        Text("After \($0) minutes").tag($0)
                    }
                }
            } value: {
                Text("After \(config.performance.idleMinutes ?? 5) minutes")
            }
            rule(
                "When it pays", "chart.line.uptrend.xyaxis",
                on: config.energy.stopIfUnprofitable, off: "Even at a loss",
                toggle: { on in store.edit(id) { $0.energy.stopIfUnprofitable = on } }
            ) {
                Picker(
                    "From", selection: Binding {
                        config.energy.minProfitPerDay
                    } set: { v in
                        store.edit(id) { $0.energy.minProfitPerDay = v }
                    }
                ) {
                    ForEach(choices([0, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2], config.energy.minProfitPerDay), id: \.self) {
                        profit($0, day.currency).tag($0)
                    }
                }
            } value: {
                profit(config.energy.minProfitPerDay, day.currency)
            }
        }
        .padding(.horizontal, 16)
        .panel()
        .disabled(!day.reachable)
    }

    private func profit(_ v: Double, _ currency: String) -> Text {
        v == 0 ? Text("Never at a loss") : Text("From \(money(v, currency)) a day")
    }

    /// One set elsewhere may not be among them.
    private func choices<T: Comparable>(_ list: [T], _ current: T?) -> [T] {
        guard let current, !list.contains(current) else { return list }
        return (list + [current]).sorted()
    }

    private func coin(_ day: Day, _ config: Config) -> some View {
        let auto = config.coin == "AUTO"
        let name = day.status?.coin.name ?? Coin.name(day.coin)
        let list = coins.filter { $0.blocker == nil || $0.id == config.coin }
            .sorted { ($0.netPerDay ?? $0.valuePerDay ?? -1e9) > ($1.netPerDay ?? $1.valuePerDay ?? -1e9) }
        return Menu {
            Picker(
                "Coin", selection: Binding {
                    config.coin
                } set: { pick in
                    guard pick != config.coin else { return }
                    let change: (inout Config) -> Void = { $0.coin = pick }
                    // Going automatic, or to the coin it is on, may well restart nothing.
                    if day.isOn, pick != "AUTO", pick != day.coin {
                        restart = Restart(name: Coin.name(pick), change: change)
                    } else {
                        store.edit(id, change)
                    }
                }
            ) {
                Text("Automatic").tag("AUTO")
                ForEach(list) { o in
                    let value = o.netPerDay ?? o.valuePerDay
                    Text(verbatim: value.map { "\(o.coin.name)  \(store.signed($0, from: day.currency))" } ?? o.coin.name)
                        .tag(o.id)
                }
            }
        } label: {
            HStack(spacing: 13) {
                CoinIcon(id: day.coin, size: 28)
                Text(auto ? "Automatic: \(name)" : "\(name)").font(size(17, .semibold))
                    .foregroundStyle(Color.fg).lineLimit(1)
                Spacer()
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Color.dim)
            }
            .frame(height: 62).contentShape(.rect)
        }
    }

    private func rule<Options: View, Value: View>(
        _ title: LocalizedStringKey, _ icon: String, on: Bool, off: LocalizedStringKey,
        toggle: @escaping (Bool) -> Void, @ViewBuilder options: () -> Options,
        @ViewBuilder value: () -> Value
    ) -> some View {
        HStack(spacing: 13) {
            Image(systemName: icon).font(.system(size: 19)).foregroundStyle(on ? Color.sky : .dim)
                .frame(width: 28)
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(size(17, .semibold)).foregroundStyle(Color.fg).lineLimit(1)
                    .minimumScaleFactor(0.8)
                if on {
                    Menu {
                        options()
                    } label: {
                        HStack(spacing: 4) {
                            value()
                            Image(systemName: "chevron.up.chevron.down").font(.system(size: 9, weight: .bold))
                        }
                        .font(size(14)).foregroundStyle(Color.sky).contentShape(.rect)
                    }
                } else {
                    Text(off).font(size(14)).foregroundStyle(Color.dim)
                }
            }
            Spacer(minLength: 8)
            Toggle(title, isOn: Binding { on } set: { toggle($0) }).labelsHidden().tint(.blue)
        }
        .frame(minHeight: 62)
        .overlay(alignment: .top) { Rectangle().fill(Color.hairline).frame(height: 1) }
    }

    // MARK: - Start, pause, stop

    private func actions(_ day: Day) -> some View {
        let busy = store.busy.contains(id)
        let blocked = !day.reachable || busy || (day.state == .stopped && day.status?.startBlocker != nil)
        let resting = if case .pausedUntil = day.state { true } else { false }
        return HStack(spacing: 10) {
            Button {
                switch day.state {
                case .running: pausing = true
                case .held: overriding = true
                case .unreachable: Task { await store.retry() }
                default: Task { await store.power([id], on: true) }
                }
            } label: {
                HStack(spacing: 10) {
                    if busy || day.state == .connecting {
                        ProgressView().tint(.white)
                    } else {
                        Image(systemName: icon(day.state)).contentTransition(.symbolEffect(.replace))
                    }
                    Text(title(day.state))
                }
                .font(size(18, .bold)).foregroundStyle(.white)
                .lineLimit(1).minimumScaleFactor(0.7)
                .frame(maxWidth: .infinity).frame(height: 64)
                .contentShape(.capsule)
            }
            .buttonStyle(.plain)
            .glassEffect(.regular.tint(.blue).interactive(), in: .capsule)
            .overlay(alignment: .top) { SnowCap().frame(height: 14).padding(.horizontal, 30).offset(y: -7) }
            .disabled(blocked && day.state != .unreachable)
            .opacity(blocked && !busy && day.state != .unreachable ? 0.55 : 1)
            .confirmationDialog(
                "Mine now, whatever the rules say?", isPresented: $overriding, titleVisibility: .visible
            ) {
                ForEach([1, 2, 4], id: \.self) { hours in
                    Button("For \(hours) hours") { Task { await store.mineNow(id, minutes: hours * 60) } }
                }
            }
            if day.isOn || resting {
                Button {
                    Task { await store.power([id], on: false) }
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "stop.fill")
                        Text("Stop")
                    }
                    .font(size(18, .semibold)).foregroundStyle(Color.fg)
                    .frame(width: 138, height: 64).contentShape(.capsule)
                }
                .buttonStyle(.plain)
                .glassEffect(.regular.interactive(), in: .capsule)
                .disabled(busy)
                .transition(.scale(scale: 0.8).combined(with: .opacity))
            }
        }
        .animation(.smooth(duration: 0.3), value: day.state)
        .sensoryFeedback(.impact(weight: .medium), trigger: day.isOn)
    }

    private func icon(_ state: RunState) -> String {
        switch state {
        case .running: "pause.fill"
        case .unreachable: "arrow.clockwise"
        default: "play.fill"
        }
    }

    private func title(_ state: RunState) -> LocalizedStringKey {
        switch state {
        case .running: "Pause"
        case .held: "Mine now"
        case .pausedUntil: "Resume now"
        case .unreachable: "Try again"
        case .connecting: "Connecting…"
        case .busy: "Preparing"
        case .stopped, .failed: "Start"
        }
    }
}

// MARK: - The day

private struct Today: View {
    @Environment(Store.self) private var store
    let day: Day
    let now: Date

    var body: some View {
        GeometryReader { box in
            let width = box.size.width
            let at = minuteOf(now) / dayMinutes * width
            ZStack(alignment: .topLeading) {
                Color.track
                Bars(day: day, radius: 0)
                // The same words twice: dark on the mined stretches, light everywhere else.
                words(width, at, dark: false)
                words(width, at, dark: true)
                    .mask(alignment: .topLeading) {
                        MinedMask(day: day, width: width)
                    }
                    .accessibilityHidden(true)
            }
            .clipShape(.rect(cornerRadius: 30, style: .continuous))
            // Late in the day the words reach under the line: it stops above them.
            Rectangle().fill(Color.blue).frame(width: 2, height: at + 14 > width - 124 ? 114 : 196)
                .offset(x: at - 1)
            NowPill(now: now).position(x: min(width - 30, max(30, at)), y: 0)
        }
        .frame(height: 196)
        .monospacedDigit()
        .animation(.smooth(duration: 0.4), value: day.state)
    }

    private func words(_ width: CGFloat, _ at: CGFloat, dark: Bool) -> some View {
        let main = dark ? Color.ink : .fg
        let quiet = dark ? Color(hex: 0x45414f) : Color(hex: 0xdfe3ea)
        let (big, small) = ahead
        // Beside the line of now, but never over the figure nor out of the edge.
        let x = min(width - 124, max(at + 14, 212))
        return ZStack(alignment: .topLeading) {
            HStack(spacing: 11) {
                CoinIcon(id: day.coin, size: 44)
                VStack(alignment: .leading, spacing: 1) {
                    Text(Coin.name(day.coin)).font(.system(size: 21, weight: .bold)).tracking(-0.4)
                        .foregroundStyle(main)
                    Text(since).font(.system(size: 14)).foregroundStyle(quiet)
                }
            }
            .padding(18)
            VStack(alignment: .leading, spacing: 0) {
                Text(store.signed(day.soFar, from: day.currency))
                    .font(.system(size: 52, weight: .bold)).tracking(-2.3).foregroundStyle(main)
                    .lineLimit(1).minimumScaleFactor(0.5)
                    .contentTransition(.numericText(value: day.soFar ?? 0))
                    .frame(width: x - 30, alignment: .leading)
                Text("net so far").font(.system(size: 14)).foregroundStyle(quiet)
            }
            .padding(.leading, 18).padding(.bottom, 16)
            .frame(maxHeight: .infinity, alignment: .bottom)
            VStack(alignment: .leading, spacing: 0) {
                Text(big).font(.system(size: 27, weight: .bold)).tracking(-0.8).foregroundStyle(main)
                    .frame(height: 34)
                Text(small).font(.system(size: 14)).foregroundStyle(quiet)
            }
            .lineLimit(1).minimumScaleFactor(0.7)
            .frame(width: 118, alignment: .leading)
            .padding(.bottom, 16)
            .frame(maxHeight: .infinity, alignment: .bottom)
            .offset(x: x)
        }
        .frame(width: width, height: 196, alignment: .topLeading)
    }

    private var since: String {
        guard day.state == .running, let started = day.status?.sessionStarted else { return stateWord }
        let time = Duration.seconds(max(60, now.timeIntervalSince1970 - started))
            .formatted(.units(allowed: [.days, .hours, .minutes], width: .narrow, maximumUnitCount: 2))
        return String(localized: "for \(time)")
    }

    private var stateWord: String {
        switch day.state {
        case .running: String(localized: "working")
        case .pausedUntil: String(localized: "paused")
        case .stopped: String(localized: "stopped")
        default: day.note.text
        }
    }

    private var ahead: (String, String) {
        switch day.state {
        case .running:
            return (
                store.signed(day.total, from: day.currency), String(localized: "by the end of the day")
            )
        case .held("in_use"):
            return (String(localized: "In use"), String(localized: "back when it's free"))
        case .held: return (String(localized: "Waiting"), String(localized: "not worth it now"))
        case .pausedUntil(let ends):
            let time = ends.formatted(date: .omitted, time: .shortened)
            return Calendar.current.isDate(ends, inSameDayAs: now)
                ? (time, String(localized: "back to work"))
                : (String(localized: "Tomorrow"), String(localized: "back at \(time)"))
        case .stopped:
            if let next = day.plan.first {
                return (clock(next.start), String(localized: "back to work"))
            }
            return (String(localized: "Stopped"), String(localized: "until you start it"))
        case .unreachable: return ("—", String(localized: "can't be reached"))
        case .failed: return (String(localized: "Error"), String(localized: "see below"))
        case .connecting, .busy: return ("…", day.note.text)
        }
    }
}

/// Where a day was mined: what is written over it turns dark there.
struct MinedMask: View {
    let day: Day
    let width: CGFloat

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.clear
            ForEach(Array(day.past.enumerated()), id: \.offset) { _, b in
                Rectangle()
                    .frame(width: (b.end - b.start) / dayMinutes * width)
                    .offset(x: b.start / dayMinutes * width)
            }
        }
    }
}

// MARK: - The sensors

private struct Sensors: View {
    let day: Day
    let samples: [Readings.Sample]

    var body: some View {
        let running = day.state == .running
        let speed = running ? day.status?.stats?.hashrate10s ?? day.row.hashrate : nil
        let (figure, unit) = hashrate(speed)
        HStack(spacing: 16) {
            Dial(temp: day.row.tempC, limit: day.config?.safety.maxTempC ?? day.row.maxTempC ?? 85)
                .frame(maxWidth: .infinity)
            VStack(spacing: 10) {
                readout(figure, unit, samples.map(\.hash), Coin.color(day.coin), running)
                readout(
                    day.row.powerW.map { "\(Int($0.rounded()))" } ?? "—", "W", samples.map(\.power), .sky,
                    running)
            }
            .frame(maxWidth: .infinity)
        }
        .padding(16)
        .frame(height: 142)
        .monospacedDigit()
        .panel()
    }

    private func readout(
        _ value: String, _ unit: String, _ line: [Double?], _ color: Color, _ on: Bool
    ) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(value).font(.system(size: 27, weight: .bold)).tracking(-0.7).foregroundStyle(Color.fg)
                .lineLimit(1).minimumScaleFactor(0.6).frame(height: 31)
                .contentTransition(.numericText())
            Text(unit).font(.system(size: 14)).foregroundStyle(Color.dim)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(height: 50)
        .background(alignment: .trailing) {
            GeometryReader { box in
                Spark(values: line.compactMap(\.self), color: color)
                    .frame(width: box.size.width * 0.5)
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
            .opacity(on ? 1 : 0)
        }
        .animation(.smooth, value: value)
        .accessibilityElement(children: .combine)
    }
}

/// "126", "TH/s".
func hashrate(_ h: Double?) -> (String, String) {
    guard let h, h.isFinite else { return ("0", "H/s") }
    let units = ["H/s", "kH/s", "MH/s", "GH/s", "TH/s", "PH/s", "EH/s"]
    var (value, i) = (h, 0)
    while value >= 1000, i < units.count - 1 {
        value /= 1000
        i += 1
    }
    return (value.formatted(.number.precision(.significantDigits(1...3))), units[i])
}

/// The hottest chip on a half dial, with a notch at the limit. It spans 110 degrees.
private struct Dial: View {
    let temp: Double?
    let limit: Double
    private static let span = 110.0

    var body: some View {
        let hot = (temp ?? 0) >= limit
        let near = (temp ?? 0) >= limit - 10
        GeometryReader { box in
            let scale = min(box.size.width / 200, box.size.height / 116)
            ZStack {
                arc(0, 1).stroke(Color(hex: 0x2c3541), style: .init(lineWidth: 12, lineCap: .round))
                if let temp, temp > 0 {
                    arc(0, min(1, temp / Self.span))
                        .stroke(
                            hot ? Color.bad : near ? .warm : .blue,
                            style: .init(lineWidth: 12, lineCap: .round))
                }
                notch.stroke(Color.warm, style: .init(lineWidth: 4, lineCap: .round))
                Text(verbatim: temp.map { "\(Int($0.rounded()))°" } ?? "—")
                    .font(.system(size: 42, weight: .bold)).foregroundStyle(Color.fg)
                    .contentTransition(.numericText(value: temp ?? 0))
                    .position(x: 102, y: 74)
                Text("max \(Int(limit))°").font(.system(size: 15)).foregroundStyle(Color.dim)
                    .position(x: 100, y: 107)
            }
            .frame(width: 200, height: 116)
            .scaleEffect(scale)
            .frame(width: box.size.width, height: box.size.height)
        }
        .animation(.smooth, value: temp)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Temperature")
        .accessibilityValue(Text(verbatim: temp.map { "\(Int($0))° / \(Int(limit))°" } ?? "—"))
    }

    private func arc(_ from: Double, _ to: Double) -> some Shape {
        Circle().trim(from: from / 2, to: to / 2)
            .rotation(.degrees(180))
            .size(width: 160, height: 160)
            .offset(x: 20, y: 16)
    }

    private var notch: Path {
        let a = (min(1, limit / Self.span) - 1) * .pi
        return Path { p in
            p.move(to: CGPoint(x: 100 + 67 * cos(a), y: 96 + 67 * sin(a)))
            p.addLine(to: CGPoint(x: 100 + 93 * cos(a), y: 96 + 93 * sin(a)))
        }
    }
}

private struct Spark: View {
    let values: [Double]
    let color: Color

    var body: some View {
        GeometryReader { box in
            if values.count > 2, let low = values.min(), let high = values.max() {
                // A steady reading stays a flat line: small wobbles are not drawn as peaks.
                let range = max(high - low, high * 0.08, 1e-9)
                let points = values.enumerated().map { i, v in
                    CGPoint(
                        x: box.size.width * Double(i) / Double(values.count - 1),
                        y: 14 + (1 - (v - low) / range) * (box.size.height - 26))
                }
                let line = Path { $0.addLines(points) }
                Path { p in
                    p.addPath(line)
                    p.addLine(to: CGPoint(x: box.size.width, y: box.size.height))
                    p.addLine(to: CGPoint(x: 0, y: box.size.height))
                }
                .fill(color.opacity(0.16))
                line.stroke(color, style: .init(lineWidth: 2, lineJoin: .round))
            }
        }
        .accessibilityHidden(true)
    }
}
