import Foundation

/// Today on a computer's line, in minutes from midnight: a port of the desktop's
/// `lib/day.ts` (same rules as the engine). `Checks.day()` holds its tests.
nonisolated struct Block: Codable, Equatable {
    var start: Double
    var end: Double
    var coin: String?
}

let dayMinutes = 1440.0
private let slot = 10.0

/// Monday = 0; windows may cross midnight.
func inWindow(_ days: [Bool], _ start: Int, _ end: Int, weekday: Int, minute: Double) -> Bool {
    guard days.count == 7 else { return false }
    let (from, to) = (Double(start), Double(end))
    if start == end { return days[weekday % 7] }
    if from < to { return days[weekday % 7] && minute >= from && minute < to }
    if minute >= from { return days[weekday % 7] }
    if minute < to { return days[(weekday + 6) % 7] }
    return false
}

func weekday(_ date: Date) -> Int { (Calendar.current.component(.weekday, from: date) + 5) % 7 }

func minuteOf(_ date: Date) -> Double {
    let c = Calendar.current.dateComponents([.hour, .minute], from: date)
    return Double((c.hour ?? 0) * 60 + (c.minute ?? 0))
}

func midnight(_ date: Date) -> Double {
    Calendar.current.startOfDay(for: date).timeIntervalSince1970
}

/// Price through the day; a market tariff has no known future, so the price of now ahead.
func price(_ c: Config, _ s: Status?, now: Date, at minute: Double) -> Double? {
    if c.energy.dynamic?.enabled == true, minute >= minuteOf(now), let p = s?.energyPrice {
        return p
    }
    let band = c.energy.bands.first {
        inWindow($0.days, $0.startMinute, $0.endMinute, weekday: weekday(now), minute: minute)
    }
    return band?.price ?? c.energy.pricePerKwh ?? s?.energyPrice
}

struct PriceStep: Equatable {
    var start: Double
    var end: Double
    var price: Double
}

func priceSteps(_ price: (Double) -> Double?) -> [PriceStep] {
    var out: [PriceStep] = []
    for m in stride(from: 0, to: dayMinutes, by: 15) {
        guard let p = price(m) else { continue }
        if let last = out.last, last.price == p, last.end == m {
            out[out.count - 1].end = m + 15
        } else {
            out.append(PriceStep(start: m, end: m + 15, price: p))
        }
    }
    return out
}

/// When a computer mined today, from its own samples: buckets with a speed, joined over the
/// short breaks of a restart, one block per coin.
func minedBlocks(_ stats: StatsReport, history: History?, coin: String?, from: Double) -> [Block] {
    let coins = history?.coins ?? []
    let span = (stats.to - stats.from) / 60
    let join = max(10, span / 60 * 1.5)
    var out: [Block] = []
    for p in stats.series where (p.hashrate ?? 0) > 0 {
        let start = (p.ts - from) / 60
        let end = start + span / 60
        if end <= 0 || start >= dayMinutes { continue }
        let near = coins.last { $0.ts <= p.ts + span } ?? coins.first
        let c = near.flatMap { abs($0.ts - p.ts) < 3600 ? $0.coin : nil } ?? coin
        if let last = out.last, last.coin == c, start - last.end <= join {
            out[out.count - 1].end = min(dayMinutes, end)
        } else {
            out.append(Block(start: max(0, start), end: min(dayMinutes, end), coin: c))
        }
    }
    return out
}

private func rates(_ s: Status, _ row: DeviceRow) -> (revenue: Double?, kwh: Double?) {
    var kwh = row.powerW.map { $0 * 24 / 1000 }
    if let cost = s.projection?.energyCostPerDay, let price = s.energyPrice, price > 0 {
        kwh = cost / price
    }
    return (s.projection?.valuePerDay ?? row.revenueDay, kwh)
}

/// The rest of the day by the computer's own rules (schedule, only when it pays, a break
/// that ends). Empty while it waits for something no clock tells (someone using it).
func planned(_ c: Config, _ s: Status, _ row: DeviceRow, now: Date) -> [Block] {
    if s.held == "in_use" { return [] }
    let from = minuteOf(now)
    let (revenue, kwh) = rates(s, row)
    func inHours(_ m: Double) -> Bool {
        inWindow(
            c.schedule.days, c.schedule.startMinute, c.schedule.endMinute, weekday: weekday(now),
            minute: m)
    }
    let on = s.isOn
    // Started by hand outside its hours, it keeps going; stopped by hand inside them, it
    // stays off until they start again.
    var follows = c.schedule.enabled && inHours(from) == on
    let back = s.resumeInSecs.map { from + $0 / 60 }
    // "Mine now": no rule counts until then, every one after.
    let free = s.rulesOffSecs.map { from + $0 / 60 } ?? from
    var out: [Block] = []
    for m in stride(from: from, to: dayMinutes, by: slot) {
        if c.schedule.enabled, s.rulesOffSecs != nil, m >= free { follows = true }
        if c.schedule.enabled, inHours(m) == on { follows = true }
        var runs = m < free || (follows ? inHours(m) : on || (back.map { m >= $0 } ?? false))
        if m >= free, runs, c.energy.stopIfUnprofitable, let revenue, let kwh,
            let p = price(c, s, now: now, at: m), revenue - kwh * p < c.energy.minProfitPerDay
        {
            runs = false
        }
        guard runs else { continue }
        let end = min(dayMinutes, m + slot)
        if let last = out.last, last.end == m {
            out[out.count - 1].end = end
        } else {
            out.append(Block(start: m, end: end, coin: s.coin.id))
        }
    }
    return out
}

/// What the blocks ahead should leave, net when the electricity has a price.
func aheadValue(_ c: Config, _ s: Status, _ row: DeviceRow, _ plan: [Block], now: Date) -> Double {
    let (revenue, kwh) = rates(s, row)
    guard let revenue else { return 0 }
    var sum = 0.0
    for b in plan {
        for m in stride(from: b.start, to: b.end, by: slot) {
            let cost = price(c, s, now: now, at: m).flatMap { p in kwh.map { $0 * p } } ?? 0
            sum += (revenue - cost) / dayMinutes * min(slot, b.end - m)
        }
    }
    return sum
}

/// What was read from a computer, and the midnight it was read for.
nonisolated struct Read: Codable {
    var config: Config?
    var status: Status?
    var stats: StatsReport?
    var history: History?
    var from: Double
    /// When `status` was read: its countdowns go on from there.
    var at: Double
}

enum RunState: Equatable {
    case connecting, unreachable, running, held(String), pausedUntil(Date), stopped, failed, busy
}

/// What a computer earned until now and will by midnight, with the blocks behind it.
struct Day: Identifiable {
    var row: DeviceRow
    var config: Config?
    var status: Status?
    var stats: StatsReport?
    var past: [Block] = []
    var plan: [Block] = []
    var soFar: Double?
    var total: Double?
    var state: RunState = .connecting

    var id: String { row.id }
    var coin: String? { status?.coin.id ?? row.coin }
    var currency: String { config?.energy.currency ?? row.currency }
    var isOn: Bool {
        switch state {
        case .running, .held: true
        default: false
        }
    }
    var reachable: Bool { state != .connecting && state != .unreachable }

    init(_ row: DeviceRow, _ read: Read?, now: Date) {
        self.row = row
        let from = midnight(now)
        let today = read?.from == from ? read : nil
        config = read?.config
        status = read?.status
        stats = today?.stats
        let minute = minuteOf(now)

        // The cached state of a computer we are still reaching keeps its day on screen.
        let live = row.conn == "online" || row.conn == "connecting"
        if let stats {
            past = minedBlocks(stats, history: today?.history, coin: coin, from: from)
                .map { Block(start: $0.start, end: min($0.end, minute), coin: $0.coin) }
                .filter { $0.end > $0.start }
            let e = stats.earnings
            soFar = e.netProfit ?? e.netValue ?? 0
        }
        if live, let config, let status {
            plan = planned(config, status, row, now: now)
            // Mining now: the last bucket may still be open, so the block reaches the line.
            if status.state == "running", let last = past.last, minute - last.end < 20 {
                past[past.count - 1].end = minute
            }
        }
        if soFar != nil || !plan.isEmpty {
            var ahead = 0.0
            if live, let config, let status {
                ahead = aheadValue(config, status, row, plan, now: now)
            }
            total = (soFar ?? 0) + ahead
        }
        state = Self.state(row, status, read?.at ?? 0)
    }

    private static func state(_ row: DeviceRow, _ status: Status?, _ at: Double) -> RunState {
        if row.conn == "connecting" { return .connecting }
        if !row.online { return .unreachable }
        guard let s = status else { return row.mining == "mining" ? .running : .busy }
        if s.state == "error" { return .failed }
        if let held = s.held { return .held(held) }
        if s.state == "running" || s.state == "paused" { return .running }
        if let secs = s.resumeInSecs {
            return .pausedUntil(Date(timeIntervalSince1970: at + secs))
        }
        if let job = s.job, !job.done { return .busy }
        return .stopped
    }

    /// The stretches mined so far, for the lock screen.
    var lanes: [Lane] {
        past.map { Lane(start: $0.start / dayMinutes, end: $0.end / dayMinutes) }
    }
}
