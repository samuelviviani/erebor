import SwiftUI
import UniformTypeIdentifiers

/// What mining really left, day by day, on every computer.
struct EarningsView: View {
    @Environment(Store.self) private var store
    let shown: Bool
    @State private var back = 0
    @State private var picked: Int?

    var body: some View {
        let first = month(back)
        let days = Calendar.current.range(of: .day, in: .month, for: first)?.count ?? 31
        let months = store.rows.compactMap { row -> Entry? in
            store.months[row.id]?[Store.monthKey(first)].map {
                Entry(day: Day(row, store.reads[row.id], now: store.now), month: $0)
            }
        }
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    headline(months, first).padding(.horizontal, 8)
                    Chart(
                        bars: (1...days).map { bar($0, months) },
                        today: back == 0 ? Calendar.current.component(.day, from: store.now) : days,
                        picked: $picked, first: first, currency: store.currency)
                    split(months)
                    Mined(days: months.map(\.day))
                    computers(months)
                }
                .padding(.horizontal, 12)
                .padding(.bottom, 96)
            }
            .background(Color.ground)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        Picker("Month", selection: $back) {
                            ForEach(0..<12) { Text(name($0)).tag($0) }
                        }
                    } label: {
                        HStack(spacing: 7) {
                            Text(name(back)).font(.system(size: 16, weight: .semibold))
                            Image(systemName: "chevron.down").font(.system(size: 11, weight: .bold))
                        }
                        .padding(.horizontal, 6)
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    ShareLink(
                        item: csv(months, first, days),
                        preview: SharePreview(Text(verbatim: "Erebor \(Store.monthKey(first)).csv")))
                        .disabled(months.isEmpty)
                }
            }
            .toolbarTitleDisplayMode(.inline)
            .tint(Color.fg)
        }
        .monospacedDigit()
        .onChange(of: back) { picked = nil }
        .task(id: "\(shown) \(back) \(store.rows.filter(\.online).map(\.id))") {
            guard shown else { return }
            while !Task.isCancelled {
                await store.loadMonth(first)
                try? await Task.sleep(for: .seconds(120))
            }
        }
    }

    struct Entry {
        let day: Day
        let month: Month
    }

    private func month(_ back: Int) -> Date {
        let calendar = Calendar.current
        let this = calendar.dateInterval(of: .month, for: store.now)?.start ?? store.now
        return calendar.date(byAdding: .month, value: -back, to: this) ?? this
    }

    private func name(_ back: Int) -> String {
        let date = month(back)
        let same = Calendar.current.isDate(date, equalTo: store.now, toGranularity: .year)
        let s = date.formatted(same ? .dateTime.month(.wide) : .dateTime.month(.wide).year())
        return s.prefix(1).uppercased() + s.dropFirst()
    }

    private func shownNet(_ sum: Month.Sum, _ day: Day) -> Double {
        store.convert(sum.net, from: day.currency) ?? 0
    }

    private func headline(_ months: [Entry], _ first: Date) -> some View {
        let priced = months.contains(where: \.month.priced) || months.isEmpty
        let total = months.reduce(0) { sum, e in
            sum + shownNet(picked.map { e.month.days[$0] ?? .init() } ?? e.month.total, e.day)
        }
        let when = picked.flatMap { Calendar.current.date(byAdding: .day, value: $0 - 1, to: first) }?
            .formatted(.dateTime.day().month(.wide)) ?? first.formatted(.dateTime.month(.wide))
        return VStack(alignment: .leading, spacing: 0) {
            Text(priced ? "Net, \(when)" : "Revenue, \(when)").font(size(16)).foregroundStyle(Color.dim)
            Text(months.isEmpty ? "—" : money(total, store.currency, signed: true))
                .font(.system(size: 76, weight: .bold)).tracking(-3.3).foregroundStyle(Color.fg)
                .lineLimit(1).minimumScaleFactor(0.5)
                .contentTransition(.numericText(value: total))
                .frame(height: 82)
                .accessibilityAddTraits(.isHeader)
        }
        .animation(.smooth(duration: 0.3), value: total)
    }

    /// A day's net on every computer, by coin. One whose coins aren't known counts as the
    /// coin it is on now.
    private func bar(_ day: Int, _ months: [Entry]) -> [Chart.Part] {
        var sums: [String: Double] = [:]
        for e in months {
            guard let sum = e.month.days[day] else { continue }
            let net = shownNet(sum, e.day)
            for (coin, share) in e.month.coins[day] ?? [e.day.coin ?? "": 1] {
                sums[coin, default: 0] += net * share
            }
        }
        return sums.map { Chart.Part(coin: $0.key, value: $0.value) }.sorted { $0.coin > $1.coin }
    }

    @ViewBuilder private func split(_ months: [Entry]) -> some View {
        let revenue = months.reduce(0) { $0 + (store.convert($1.month.total.revenue, from: $1.day.currency) ?? 0) }
        let cost = months.reduce(0) { $0 + (store.convert($1.month.total.cost, from: $1.day.currency) ?? 0) }
        if revenue > 0 {
            let net = revenue - cost
            VStack(spacing: 10) {
                HStack(alignment: .firstTextBaseline) {
                    Text("Revenue").font(size(16)).foregroundStyle(Color.soft)
                    Spacer()
                    Text(money(revenue, store.currency)).font(size(22, .bold)).tracking(-0.4)
                }
                if cost > 0 {
                    GeometryReader { box in
                        // Each keeps room for its figure, whatever the proportion.
                        let width = net > 0 ? min(box.size.width - 92, max(150, box.size.width * cost / revenue)) : box.size.width
                        HStack(spacing: 3) {
                            Text("Electricity \(money(cost, store.currency))")
                                .padding(.leading, 12)
                                .frame(width: width, height: 38, alignment: .leading)
                                .background(
                                    Color.raised,
                                    in: .rect(
                                        topLeadingRadius: 12, bottomLeadingRadius: 12,
                                        bottomTrailingRadius: net > 0 ? 4 : 12, topTrailingRadius: net > 0 ? 4 : 12))
                            if net > 0 {
                                Text(money(net, store.currency))
                                    .frame(maxWidth: .infinity).frame(height: 38)
                                    .background(
                                        Color.blue,
                                        in: .rect(
                                            topLeadingRadius: 4, bottomLeadingRadius: 4,
                                            bottomTrailingRadius: 12, topTrailingRadius: 12))
                            }
                        }
                        .font(.system(size: 14, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.7)
                    }
                    .frame(height: 38)
                }
            }
            .foregroundStyle(Color.fg)
            .padding(.horizontal, 16).padding(.vertical, 14)
            .panel()
        }
    }

    private func computers(_ months: [Entry]) -> some View {
        let list = months.map { ($0.day, shownNet($0.month.total, $0.day)) }.sorted { $0.1 > $1.1 }
        let top = max(list.map { abs($0.1) }.max() ?? 0, 0.01)
        return VStack(spacing: 0) {
            ForEach(list, id: \.0.id) { day, net in
                HStack(spacing: 10) {
                    Text(day.row.name).lineLimit(1).frame(width: 112, alignment: .leading)
                    GeometryReader { box in
                        Capsule().fill(net < 0 ? Color.raised : Coin.color(day.coin))
                            .frame(width: max(5, box.size.width * abs(net) / top), height: 10)
                            .frame(maxHeight: .infinity)
                    }
                    Text(money(net, store.currency, signed: true)).fontWeight(.semibold)
                        .lineLimit(1).fixedSize()
                        .frame(minWidth: 76, alignment: .trailing)
                }
                .font(size(16)).foregroundStyle(Color.fg)
                .frame(height: 34)
                .accessibilityElement(children: .combine)
            }
        }
        .padding(.horizontal, 8).padding(.top, 2)
    }

    // MARK: - Sharing

    private func csv(_ months: [Entry], _ first: Date, _ days: Int) -> CSV {
        var lines = ["date,computer,revenue,electricity,net,currency"]
        for day in 1...days {
            let date = Calendar.current.date(byAdding: .day, value: day - 1, to: first) ?? first
            for e in months {
                guard let sum = e.month.days[day], sum.revenue != 0 || sum.cost != 0 else { continue }
                let name = e.day.row.name.replacingOccurrences(of: "\"", with: "\"\"")
                let figures = [sum.revenue, sum.cost, sum.net]
                    .map { String(format: "%.4f", locale: Locale(identifier: "en_US_POSIX"), $0) }
                let stamp = date.formatted(.iso8601.year().month().day().timeZone(separator: .omitted).dateSeparator(.dash)).prefix(10)
                lines.append("\(stamp),\"\(name)\",\(figures.joined(separator: ",")),\(e.day.currency)")
            }
        }
        return CSV(name: "Erebor \(Store.monthKey(first))", text: lines.joined(separator: "\n") + "\n")
    }
}

nonisolated struct CSV: Transferable {
    let name: String
    let text: String

    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(exportedContentType: .commaSeparatedText) { Data($0.text.utf8) }
            .suggestedFileName { "\($0.name).csv" }
    }
}

/// A bar a day, its coins stacked. Days that lost money hang below the line.
struct Chart: View {
    struct Part {
        let coin: String
        let value: Double
    }
    let bars: [[Part]]
    /// The last day there is something to pick.
    let today: Int
    @Binding var picked: Int?
    let first: Date
    let currency: String

    var body: some View {
        let nets = bars.map { $0.reduce(0) { $0 + $1.value } }
        let (top, low) = (max(nets.max() ?? 0, 0), min(nets.min() ?? 0, 0))
        let step = nice((top - low) / 2.6)
        let range = max(top - low, step)
        let pin = picked ?? today
        VStack(spacing: 7) {
            GeometryReader { box in
                let unit = (box.size.height - 14) / range
                let zero = 14 + top.clamped(to: 0...range) * unit
                let slot = box.size.width / Double(bars.count)
                ForEach(marks(step, low, top), id: \.self) { v in
                    let y = zero - v * unit
                    Rectangle().fill(Color.hairline).frame(height: 1).offset(y: y)
                    Text(money(v, currency)).font(.system(size: 12)).foregroundStyle(Color.dim)
                        .frame(maxWidth: .infinity, alignment: .trailing).offset(y: y - 17)
                }
                ForEach(Array(bars.enumerated()), id: \.offset) { i, parts in
                    let net = nets[i]
                    Group {
                        if net >= 0 {
                            VStack(spacing: 1.5) {
                                ForEach(parts.filter { $0.value > 0 }, id: \.coin) { p in
                                    RoundedRectangle(cornerRadius: 3).fill(Coin.color(p.coin))
                                        .frame(height: max(1, p.value * unit - 1.5))
                                }
                            }
                            .frame(height: zero, alignment: .bottom)
                        } else {
                            RoundedRectangle(cornerRadius: 3).fill(Color(hex: 0x5a6675))
                                .frame(height: max(1, -net * unit)).offset(y: zero)
                        }
                    }
                    .frame(width: max(2, slot - 3)).offset(x: Double(i) * slot + 1.5)
                    .opacity(picked == nil || picked == i + 1 ? 1 : 0.35)
                }
                Color.clear.contentShape(.rect)
                    .gesture(SpatialTapGesture().onEnded { pick(at: $0.location.x / slot, toggling: true) })
                    .simultaneousGesture(
                        DragGesture(minimumDistance: 12).onChanged { drag in
                            guard abs(drag.translation.width) > abs(drag.translation.height) else { return }
                            pick(at: drag.location.x / slot, toggling: false)
                        })
            }
            .frame(height: 162)
            GeometryReader { box in
                let slot = box.size.width / Double(bars.count)
                let x = { (d: Int) in min(box.size.width - 16, max(16, (Double(d) - 0.5) * slot)) }
                ForEach([1, 8, 15, 22, bars.count], id: \.self) { d in
                    Text(verbatim: "\(d)").foregroundStyle(Color.dim).position(x: d == 1 ? 6 : d == bars.count ? box.size.width - 8 : x(d), y: 12)
                        .opacity(abs(d - pin) < 3 ? 0 : 1)
                }
                Text(verbatim: "\(pin)").fontWeight(.bold).foregroundStyle(.white)
                    .frame(width: 32, height: 24).background(Color.blue, in: .capsule)
                    .position(x: x(pin), y: 12)
            }
            .font(.system(size: 13))
            .frame(height: 24)
        }
        .padding(EdgeInsets(top: 6, leading: 14, bottom: 10, trailing: 14))
        .panel(30)
        .animation(.smooth(duration: 0.25), value: picked)
        .sensoryFeedback(.selection, trigger: picked)
        .accessibilityElement()
        .accessibilityLabel("Net by day")
        .accessibilityValue(Text(verbatim: "\(pin): \(money(nets[min(pin, nets.count) - 1], currency, signed: true))"))
        .accessibilityAdjustableAction { way in
            picked = min(today, max(1, pin + (way == .increment ? 1 : -1)))
        }
    }

    private func pick(at slot: Double, toggling: Bool) {
        let day = Int(slot) + 1
        guard slot >= 0, day <= today else { return }
        picked = toggling && picked == day ? nil : day
    }

    private func nice(_ v: Double) -> Double {
        guard v > 0 else { return 0.5 }
        let power = pow(10, floor(log10(v)))
        return ([1, 2, 5, 10].first { $0 * power >= v } ?? 10) * power
    }

    private func marks(_ step: Double, _ low: Double, _ top: Double) -> [Double] {
        stride(from: (low / step).rounded(.up) * step, through: top, by: step).filter { abs($0) > step / 2 }
    }
}

extension Double {
    func clamped(to r: ClosedRange<Double>) -> Double { min(r.upperBound, max(r.lowerBound, self)) }
}

/// Everything mined so far, coin by coin.
private struct Mined: View {
    @Environment(Store.self) private var store
    let days: [Day]

    var body: some View {
        let statuses = days.compactMap(\.status)
        let btc = statuses.reduce(0) { $0 + ($1.minedBtc ?? 0) }
        let rate = statuses.lazy.compactMap(\.market.btc).first
        let coins = Dictionary(statuses.flatMap(\.mined).map { ($0.coin, $0.amount) }, uniquingKeysWith: +)
            .filter { $0.value > 0 }.sorted { $0.value > $1.value }
        if !coins.isEmpty {
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    if btc > 0 {
                        tile(
                            "BTC", btc.formatted(.number.precision(.fractionLength(8))),
                            rate?.price(store.currency).map { "BTC ≈ \(money(btc * $0, store.currency))" }
                                ?? "BTC", wide: true)
                    }
                    ForEach(coins, id: \.key) { coin, amount in
                        tile(coin, amount.formatted(.number.precision(.significantDigits(1...3))), coin)
                    }
                }
            }
            .scrollIndicators(.hidden)
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            .scrollClipDisabled()
            .accessibilityLabel("Mined so far")
        }
    }

    private func tile(_ coin: String, _ amount: String, _ unit: String, wide: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            CoinIcon(id: coin, size: 34).padding(.bottom, 9)
            Text(amount).font(size(17, .bold)).tracking(-0.3).foregroundStyle(Color.fg)
            Text(unit).font(size(14)).foregroundStyle(Color.dim)
        }
        .lineLimit(1)
        .padding(13)
        .containerRelativeFrame(.horizontal, alignment: .leading) { width, _ in (width - 16) * (wide ? 0.43 : 0.285) }
        .frame(maxHeight: .infinity, alignment: .leading)
        .panel(24)
        .accessibilityElement(children: .combine)
    }
}
