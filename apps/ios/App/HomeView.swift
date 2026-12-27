import SwiftUI

/// Today, on one line per computer: what each has mined, what it will by its own rules,
/// what the day leaves.
struct HomeView: View {
    @Environment(Store.self) private var store
    @Binding var path: [String]
    @State private var connecting = false
    @State private var notices = false

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if store.ready, store.rows.isEmpty {
                    Welcome { connecting = true }
                } else {
                    let days = store.days
                    ScrollView {
                        VStack(alignment: .leading, spacing: 0) {
                            Total(days: days).padding(.horizontal, 8)
                            Timeline(days: days, now: store.now) { path.append($0) }
                                .padding(.top, 18)
                            if let day = days.first(where: { $0.row.issue != nil }) {
                                Attention(day: day) { path.append(day.id) }.padding(.top, 10)
                            }
                        }
                        .padding(.horizontal, 12)
                        .padding(.bottom, 96)
                    }
                    .refreshable { await store.retry() }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.ground)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Logo().foregroundStyle(Color.fg).frame(width: 34, height: 34)
                }
                .sharedBackgroundVisibility(.hidden)
                ToolbarItemGroup(placement: .topBarTrailing) {
                    if !store.rows.isEmpty {
                        Button("Notifications", systemImage: "bell") { notices = true }
                            .badge(store.unread)
                        Button("Add computer", systemImage: "plus") { connecting = true }
                    }
                }
            }
            .tint(Color.fg)
            .toolbarTitleDisplayMode(.inline)
            .navigationDestination(for: String.self) { ComputerView(id: $0) }
        }
        .fullScreenCover(isPresented: $connecting) { ConnectView() }
        .sheet(isPresented: $notices) { NoticesView() }
    }
}

/// Before the first computer.
private struct Welcome: View {
    let add: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            Spacer()
            Logo().foregroundStyle(Color.fg).frame(width: 132, height: 132)
            Text("Your computers, in your pocket")
                .font(size(34, .bold)).tracking(-1).multilineTextAlignment(.center)
                .padding(.top, 28)
            Text("Connect a computer running Erebor to follow it and control it from anywhere.")
                .font(size(17)).foregroundStyle(Color.soft).multilineTextAlignment(.center)
                .padding(.top, 10)
            Spacer()
            Button(action: add) { Text("Add computer").modifier(MainButton()) }
                .buttonStyle(.plain)
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 12)
    }
}

/// The blue button at the bottom of a screen.
struct MainButton: ViewModifier {
    var enabled = true
    func body(content: Content) -> some View {
        content
            .font(size(18, .bold))
            .foregroundStyle(enabled ? .white : Color.soft)
            .lineLimit(1).minimumScaleFactor(0.7)
            .frame(maxWidth: .infinity).frame(height: 64)
            .background(enabled ? Color.blue : Color(hex: 0x28303b), in: .capsule)
            .contentShape(.capsule)
    }
}

private struct Total: View {
    @Environment(Store.self) private var store
    let days: [Day]

    var body: some View {
        // Never one total over two currencies: each in the one shown, or left out.
        let known = days.compactMap { d -> (total: Double, soFar: Double)? in
            guard let total = d.total.flatMap({ store.convert($0, from: d.currency) }) else { return nil }
            return (total, store.convert(d.soFar ?? 0, from: d.currency) ?? 0)
        }
        let total = known.reduce(0) { $0 + $1.total }
        let soFar = known.reduce(0) { $0 + $1.soFar }
        let running = days.filter { $0.state == .running }
        let watts = running.reduce(0) { $0 + ($1.row.powerW ?? 0) }
        // Net only if every computer knows what its electricity costs.
        let net = days.allSatisfy { $0.status?.energyPrice != nil || !$0.reachable }
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(net ? "Today's net" : "Today's revenue")
                Spacer()
                Group {
                    if running.isEmpty {
                        Text("No one working")
                    } else if watts > 0 {
                        Text("\(running.count) of \(days.count) working, \(Int(watts.rounded())) W")
                    } else {
                        Text("\(running.count) of \(days.count) working")
                    }
                }
                .contentTransition(.numericText())
            }
            .font(size(16)).foregroundStyle(Color.dim).lineLimit(1).minimumScaleFactor(0.8)
            Text(known.isEmpty ? "—" : money(total, store.currency, signed: true))
                .font(.system(size: 82, weight: .bold)).tracking(-3.6)
                .lineLimit(1).minimumScaleFactor(0.5)
                .contentTransition(.numericText(value: total))
                .frame(height: 86)
                .accessibilityAddTraits(.isHeader)
            Text("\(money(soFar, store.currency, signed: true)) so far, the rest is an estimate")
                .font(size(15)).foregroundStyle(Color.dim)
                .opacity(known.isEmpty ? 0 : 1)
        }
        .monospacedDigit()
        .foregroundStyle(Color.fg)
        .animation(.smooth, value: total)
    }
}

/// The hours, the price of electricity over them, and a line per computer.
private struct Timeline: View {
    @Environment(Store.self) private var store
    let days: [Day]
    let now: Date
    let open: (String) -> Void

    var body: some View {
        let at = minuteOf(now) / dayMinutes
        VStack(spacing: 0) {
            hours(at)
            if let priced = days.first(where: { !steps($0).isEmpty }) {
                PriceLine(steps: steps(priced), currency: priced.currency).frame(height: 48)
            }
            ForEach(days) { day in
                Line(day: day, at: at) { open(day.id) }
            }
        }
        .monospacedDigit()
        .background(alignment: .topLeading) {
            GeometryReader { box in
                Rectangle().fill(Color.blue)
                    .frame(width: 2, height: max(0, box.size.height - 34))
                    .offset(x: at * box.size.width - 1, y: 22)
            }
        }
        .padding(.horizontal, 13).padding(.top, 12).padding(.bottom, 6)
        .panel(30)
        .animation(.smooth(duration: 0.35), value: days.map(\.state))
    }

    private func steps(_ day: Day) -> [PriceStep] {
        guard let c = day.config else { return [] }
        return priceSteps { price(c, day.status, now: now, at: $0) }
    }

    private func hours(_ at: Double) -> some View {
        GeometryReader { box in
            let width = box.size.width
            ForEach([0, 6, 12, 18, 24], id: \.self) { hour in
                let x = Double(hour) / 24
                Text(verbatim: String(format: "%02d", hour))
                    .font(.system(size: 13)).foregroundStyle(Color.dim)
                    .frame(width: 30, alignment: hour == 0 ? .leading : hour == 24 ? .trailing : .center)
                    .position(x: hour == 0 ? 15 : hour == 24 ? width - 15 : x * width, y: 13)
                    // Under the pill the hour would show through it.
                    .opacity(abs(x - at) * width < 44 ? 0 : 1)
            }
            NowPill(now: now).position(x: min(width - 26, max(26, at * width)), y: 13)
        }
        .frame(height: 26)
        .accessibilityHidden(true)
    }
}

private struct PriceLine: View {
    let steps: [PriceStep]
    let currency: String

    var body: some View {
        let prices = steps.map(\.price)
        let (low, high) = (prices.min() ?? 0, prices.max() ?? 0)
        // Dear on top, cheap lower, always with room for the figure under.
        let y = { (p: Double) in high == low ? 20.0 : 27 - (p - low) / (high - low) * 19 }
        GeometryReader { box in
            let x = { (m: Double) in m / dayMinutes * box.size.width }
            Path { path in
                for s in steps {
                    path.addRect(
                        CGRect(
                            x: x(s.start), y: y(s.price), width: x(s.end - s.start),
                            height: 44 - y(s.price)))
                }
            }
            .fill(Color.track)
            Path { path in
                for (i, s) in steps.enumerated() {
                    let from = CGPoint(x: x(s.start), y: y(s.price))
                    if i > 0, steps[i - 1].end == s.start { path.addLine(to: from) } else { path.move(to: from) }
                    path.addLine(to: CGPoint(x: x(s.end), y: y(s.price)))
                }
            }
            .stroke(Color.dim, lineWidth: 1.5)
            ForEach(steps.filter { $0.end - $0.start >= 150 }, id: \.start) { s in
                let figure = s.price.formatted(.number.precision(.fractionLength(2...3)))
                let first = s.start == steps.first { $0.end - $0.start >= 150 }?.start
                Text(verbatim: first && s.end - s.start >= 300 ? "\(figure) \(symbol(currency))/kWh" : figure)
                    .font(.system(size: 12)).foregroundStyle(s.price == high ? Color.fg : Color.soft)
                    .fixedSize()
                    .offset(x: x(s.start) + (s.start == 0 ? 6 : 7), y: y(s.price) + 2)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Electricity price")
        .accessibilityValue(
            steps.map { "\(clock($0.start)) \($0.price.formatted(.number.precision(.fractionLength(2...3))))" }
                .joined(separator: ", "))
    }

}

/// A minute of the day as a time ("07:00").
func clock(_ minute: Double) -> String {
    let date = Calendar.current.startOfDay(for: .now).addingTimeInterval(minute * 60)
    return date.formatted(date: .omitted, time: .shortened)
}

private struct Line: View {
    @Environment(Store.self) private var store
    let day: Day
    let at: Double
    let open: () -> Void

    var body: some View {
        let busy = store.busy.contains(day.id)
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                Button(action: open) {
                    HStack(spacing: 8) {
                        Text(day.row.name).font(size(18, .semibold)).tracking(-0.3)
                            .foregroundStyle(Color.fg).layoutPriority(1)
                        Text(note.text).font(size(14)).foregroundStyle(note.bad ? Color.bad : Color.dim)
                        Spacer(minLength: 8)
                        Text(store.signed(day.total, from: day.currency))
                            .font(size(18, .semibold)).tracking(-0.2).foregroundStyle(Color.fg)
                            .contentTransition(.numericText(value: day.total ?? 0))
                            // The line of now stops short of the figure.
                            .padding(.horizontal, 5).background(Color.card)
                            .padding(.horizontal, -5)
                            .layoutPriority(2)
                    }
                    .lineLimit(1)
                    .frame(maxHeight: .infinity)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                Button {
                    Task { await store.power([day.id], on: !day.isOn) }
                } label: {
                    RunGlyph(on: day.isOn, busy: busy, size: 17)
                        .foregroundStyle(day.reachable ? Color.fg : Color(hex: 0x5a6675))
                        .frame(width: 44, height: 44).contentShape(.rect)
                }
                .buttonStyle(.plain)
                .disabled(!day.reachable || busy)
                .accessibilityLabel(day.isOn ? "Stop \(day.row.name)" : "Start \(day.row.name)")
                .padding(.trailing, -10)
            }
            .frame(height: 44)
            Button(action: open) { strip }
                .buttonStyle(.plain)
                .accessibilityLabel("Open \(day.row.name)")
        }
        .padding(.bottom, 8)
        .sensoryFeedback(.impact(weight: .medium), trigger: day.isOn)
    }

    private var strip: some View {
        GeometryReader { box in
            let width = box.size.width
            Bars(day: day, radius: 13)
            // The coin's name where its first long stretch begins.
            if let b = day.past.first(where: { ($0.end - $0.start) / dayMinutes * width > 44 }) {
                let room = (b.end - b.start) / dayMinutes * width
                HStack(spacing: 8) {
                    CoinIcon(id: b.coin, size: 28)
                    if room > 120 {
                        Text(Coin.name(b.coin)).font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(Color.ink)
                    }
                }
                .frame(height: 46)
                .offset(x: b.start / dayMinutes * width + 9)
            }
            if case .held("in_use") = day.state, at < 0.66 {
                Text("When it's free").font(.system(size: 14)).foregroundStyle(Color.soft)
                    .frame(width: width - 14, height: 46, alignment: .trailing)
            }
            Rectangle().fill(Color.blue).frame(width: 2).offset(x: at * width - 1)
        }
        .frame(height: 46)
        .background(Color.track)
        .clipShape(.rect(cornerRadius: 13, style: .continuous))
        .contentShape(.rect)
    }

    private var note: (text: String, bad: Bool) { day.note }
}

/// The mined stretches of a day and the ones ahead, over the whole width.
struct Bars: View {
    let day: Day
    let radius: CGFloat

    var body: some View {
        GeometryReader { box in
            let x = { (m: Double) in m / dayMinutes * box.size.width }
            let joined = day.plan.first.map { p in (day.past.last?.end ?? -1) >= p.start - 1 } ?? false
            ForEach(Array(day.plan.enumerated()), id: \.offset) { i, b in
                let flat = i == 0 && joined
                UnevenRoundedRectangle(
                    topLeadingRadius: flat ? 0 : radius, bottomLeadingRadius: flat ? 0 : radius,
                    bottomTrailingRadius: radius, topTrailingRadius: radius, style: .continuous
                )
                .fill(Coin.ahead(b.coin))
                .frame(width: max(2, x(b.end - b.start))).offset(x: x(b.start))
            }
            ForEach(Array(day.past.enumerated()), id: \.offset) { i, b in
                let flat = i == day.past.count - 1 && joined
                UnevenRoundedRectangle(
                    topLeadingRadius: radius, bottomLeadingRadius: radius,
                    bottomTrailingRadius: flat ? 0 : radius, topTrailingRadius: flat ? 0 : radius,
                    style: .continuous
                )
                .fill(Coin.color(b.coin).shadow(.inner(color: .white.opacity(0.35), radius: 0.5, y: 1)))
                .frame(width: max(2, x(b.end - b.start))).offset(x: x(b.start))
            }
        }
    }
}

extension Day {
    /// What a computer is doing, in the few words beside its name; nothing while it mines.
    var note: (text: String, bad: Bool) {
        switch state {
        case .connecting: (String(localized: "Connecting…"), false)
        case .unreachable: (desktopText("fleet.conn.\(row.conn)") ?? row.conn, true)
        case .running: ("", false)
        case .held("in_use"): (String(localized: "In use"), false)
        case .held: (String(localized: "Waiting, not worth it now"), false)
        case .pausedUntil(let ends):
            (String(localized: "Back at \(ends.formatted(date: .omitted, time: .shortened))"), false)
        case .failed: (String(localized: "Error"), true)
        case .busy: (String(localized: "Preparing"), false)
        case .stopped:
            if let next = plan.first {
                (String(localized: "Back at \(clock(next.start))"), false)
            } else {
                (String(localized: "Stopped"), false)
            }
        }
    }

    /// What needs looking at, in a sentence (as the desktop's `useIssue`).
    var issueText: String? {
        guard let issue = row.issue else { return nil }
        let value = issue.value ?? 0
        switch issue.code {
        case "offline": return String(localized: "went offline")
        case "conn": return desktopText("fleet.conn.\(row.conn)")
        case "hot":
            return desktopText(
                "fleet.why.hot", ["t": "\(Int(value))", "max": "\(Int(row.maxTempC ?? 0))"])
        case "rejected": return desktopText("fleet.why.rejected", ["p": "\(Int(value))"])
        case "loss": return desktopText("fleet.why.loss", ["v": money(value, row.currency)])
        default:
            return row.error.map { CoreError(code: $0).localizedDescription }
                ?? desktopText("fleet.mining.error")
        }
    }
}

private struct Attention: View {
    @Environment(Store.self) private var store
    let day: Day
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 10) {
                Image(systemName: "exclamationmark.circle").font(.system(size: 20, weight: .medium))
                    .foregroundStyle(Color.bad)
                Text("\(Text(day.row.name).fontWeight(.semibold)) \(Text(verbatim: day.issueText ?? "").foregroundStyle(Color.soft))")
                    .lineLimit(2)
                Spacer(minLength: 8)
                if let when {
                    Text(Date(timeIntervalSince1970: when), format: .relative(presentation: .named))
                        .foregroundStyle(Color.dim).lineLimit(1)
                }
            }
            .font(size(15)).foregroundStyle(Color.fg)
            .padding(.horizontal, 16).frame(minHeight: 54)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }

    private var when: Double? {
        if day.row.issue?.code == "offline" { return day.row.lastSeen }
        return store.events.first { $0.deviceId == day.id && $0.level != "info" }?.ts
    }
}
