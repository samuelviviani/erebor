import ActivityKit
import SwiftUI
import UserNotifications
import WidgetKit

/// A computer's month: its exact totals, and its days shared out from them.
nonisolated struct Month: Codable {
    struct Sum: Codable {
        var revenue = 0.0
        var cost = 0.0
        var net: Double { revenue - cost }
    }
    var total = Sum()
    var priced = false
    var days: [Int: Sum] = [:]
    /// How much of each day went to each coin (0 to 1); a day without an entry is unknown.
    var coins: [Int: [String: Double]] = [:]
}

@Observable
final class Store {
    private(set) var rows: [DeviceRow] = []
    private(set) var reads: [String: Read] = [:]
    private(set) var events: [FleetEvent] = []
    /// By computer, then month ("2026-12").
    private(set) var months: [String: [String: Month]] = [:]
    private(set) var now = Date.now
    private(set) var busy: Set<String> = []
    /// The registry has been read at least once: an empty list means no computers.
    private(set) var ready = false
    var failure: String?
    /// The newest event seen in the notifications.
    var seen = UserDefaults.standard.double(forKey: "seen") {
        didSet { UserDefaults.standard.set(seen, forKey: "seen") }
    }

    @ObservationIgnored private var loop: Task<Void, Never>?
    @ObservationIgnored private var opened = Date.distantPast
    @ObservationIgnored private var loading: Set<String> = []
    @ObservationIgnored private var loaded: [String: (key: String, at: Date)] = [:]
    @ObservationIgnored private var edits: [String: Task<Void, Never>] = [:]

    init() {
        loadCache()
        ResumeIntent.run = { [weak self] id in try await self?.resumeFromLockScreen(id) }
    }

    // MARK: - On and off the screen

    func start() {
        guard loop == nil else { return }
        loop = Task {
            await open()
            while !Task.isCancelled {
                await refresh()
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    /// iOS kills the connections of an app off the screen: let go of them in good order.
    func stop() async {
        loop?.cancel()
        loop = nil
        saveCache()
        publish()
        await Core.close()
    }

    private func open() async {
        now = .now
        opened = .now
        loaded = [:]
        do {
            try await Core.open(name: UIDevice.current.name)
        } catch {
            failure = error.localizedDescription
        }
    }

    // MARK: - Reading

    /// The list comes from the controller's memory; the computers are asked for the rest
    /// once a minute, or as soon as something about them changes.
    private func refresh() async {
        now = .now
        if let list = try? await Core.call("fleet_list", as: FleetList.self) {
            settle(list.devices)
            ready = true
        }
        for row in rows where row.online {
            let key = "\(row.mining) \(row.coin ?? "")"
            if let last = loaded[row.id], last.key == key, now.timeIntervalSince(last.at) < 60 {
                continue
            }
            loaded[row.id] = (key, now)
            Task { await load(row.id) }
        }
        if let list = try? await Core.call("fleet_events", ["limit": 200], as: [FleetEvent].self) {
            events = mixed(list)
        }
    }

    /// An unreachable computer keeps what was last known of it. In the first moments every
    /// one is still being reached: that is not news yet.
    private func settle(_ fresh: [DeviceRow]) {
        let early = Date.now.timeIntervalSince(opened) < 15
        rows = fresh.map { new in
            guard !new.online else { return new }
            var row = rows.first { $0.id == new.id } ?? new
            row.name = new.name
            row.conn = early && new.conn != "unauthorized" ? "connecting" : new.conn
            row.error = new.error
            row.actions = new.actions
            row.issue = row.conn == "connecting" ? nil : new.issue
            row.mining = "idle"
            row.lastSeen = new.lastSeen ?? row.lastSeen
            return row
        }
    }

    func load(_ id: String) async {
        guard loading.insert(id).inserted else { return }
        defer { loading.remove(id) }
        let from = midnight(.now)
        let secs = max(60, (Date.now.timeIntervalSince1970 - from).rounded(.up))
        let editing = edits[id] != nil
        async let config = try? Core.engine(id, "get_config", as: Config.self)
        async let status = try? Core.engine(id, "get_status", as: Status.self)
        async let stats = try? Core.engine(
            id, "get_stats", ["rangeSecs": Int(secs), "to": Int(from + secs)], as: StatsReport.self)
        // Its own controller remembers which coin it mined when; an agent may not run one.
        async let history = try? Core.call(
            "fleet_controller",
            [
                "id": id, "cmd": "fleet_history",
                "args": ["id": "local", "rangeSecs": 86_400] as [String: Any],
            ], as: History.self)
        let (c, s, r, h) = await (config, status, stats, history)
        let old = reads[id]
        let same = old?.from == from
        reads[id] = Read(
            config: editing || edits[id] != nil ? old?.config ?? c : c ?? old?.config,
            status: s ?? old?.status, stats: r ?? (same ? old?.stats : nil),
            history: h ?? (same ? old?.history : nil), from: from,
            at: s == nil ? old?.at ?? 0 : Date.now.timeIntervalSince1970)
        await syncPause(id)
    }

    /// Just the state, for the computer on screen.
    func loadStatus(_ id: String) async {
        guard let s = try? await Core.engine(id, "get_status", as: Status.self) else { return }
        reads[id]?.status = s
        reads[id]?.at = Date.now.timeIntervalSince1970
    }

    /// What this phone saw happen, and what the computers say happened while it wasn't looking.
    private func mixed(_ own: [FleetEvent]) -> [FleetEvent] {
        // Every opening of the app reconnects to them all: news only after going offline.
        var all = own.filter { e in
            e.code != "device_reconnected"
                || own.filter { $0.deviceId == e.deviceId && $0.id < e.id }
                    .max { $0.id < $1.id }?.code == "device_offline"
        }
        for row in rows {
            for a in reads[row.id]?.status?.alerts ?? [] {
                let known = own.contains {
                    $0.deviceId == row.id && $0.code == a.code && abs($0.ts - a.ts) < 120
                }
                guard !known else { continue }
                all.append(
                    FleetEvent(
                        id: -(all.count + 1),
                        ts: a.ts, deviceId: row.id, deviceName: row.name, level: a.level,
                        code: a.code, detail: a.detail))
            }
        }
        return all.filter { $0.text != nil }.sorted { $0.ts > $1.ts }
    }

    var days: [Day] { rows.map { Day($0, reads[$0.id], now: now) } }
    func day(_ id: String) -> Day? {
        rows.first { $0.id == id }.map { Day($0, reads[id], now: now) }
    }
    var unread: Int { events.count { $0.level != "info" && $0.ts > seen } }

    // MARK: - Money

    /// One currency for every total: the first computer's bill.
    var currency: String {
        rows.lazy.compactMap { self.reads[$0.id]?.config?.energy.currency }.first
            ?? rows.first?.currency ?? "EUR"
    }

    /// Nil without an exchange rate: never a wrong figure.
    func convert(_ value: Double, from: String) -> Double? {
        if from == currency { return value }
        guard
            let btc = reads.values.lazy.compactMap({ $0.status?.market.btc }).first(where: {
                $0.price(from) != nil && $0.price(currency) != nil
            })
        else { return nil }
        guard let a = btc.price(from), let b = btc.price(currency) else { return nil }
        return value / a * b
    }

    func signed(_ value: Double?, from: String? = nil) -> String {
        guard let value else { return "—" }
        let from = from ?? currency
        let converted = convert(value, from: from)
        return money(converted ?? value, converted == nil ? from : currency, signed: true)
    }

    // MARK: - Acting

    func perform(_ ids: [String], _ work: () async throws -> Void) async {
        busy.formUnion(ids)
        do {
            try await work()
        } catch {
            failure = error.localizedDescription
        }
        for id in ids {
            await loadStatus(id)
            loaded[id] = nil
        }
        busy.subtract(ids)
    }

    func power(_ ids: [String], on: Bool) async {
        await perform(ids) {
            if let id = ids.first, ids.count == 1 {
                try await Core.engine(id, on ? "start_mining" : "stop_mining")
                return
            }
            let results = try await Core.call(
                "fleet_mining", ["ids": ids, "action": on ? "start" : "stop"], as: [OpResult].self)
            let failed = results.compactMap { r in
                r.error.map { "\(r.name): \(CoreError(code: $0).localizedDescription)" }
            }
            if !failed.isEmpty { failure = failed.joined(separator: "\n") }
        }
    }

    func pause(_ id: String, until: Date) async {
        await perform([id]) {
            let minutes = max(1, Int((until.timeIntervalSinceNow / 60).rounded()))
            try await Core.engine(id, "stop_for", ["minutes": minutes])
        }
        await syncPause(id)
    }

    func mineNow(_ id: String, minutes: Int) async {
        await perform([id]) { try await Core.engine(id, "mine_now", ["minutes": minutes]) }
    }

    /// Change settings: shown at once, then written over the computer's own copy, one change
    /// after the other. Refused, they go back to what the computer says.
    func edit(_ id: String, _ change: (inout Config) -> Void) {
        guard let old = reads[id]?.config else { return }
        var new = old
        change(&new)
        guard new != old, let patch = try? changes(from: old, to: new) else { return }
        reads[id]?.config = new
        let before = edits[id]
        let task = Task {
            await before?.value
            do {
                let raw = try await Core.rawConfig(id)
                try await Core.engine(id, "update_config", ["config": merge(patch, into: raw)])
            } catch {
                failure = error.localizedDescription
                if let c = try? await Core.engine(id, "get_config", as: Config.self) {
                    reads[id]?.config = c
                }
            }
        }
        edits[id] = task
        Task {
            await task.value
            if edits[id] == task { edits[id] = nil }
            await loadStatus(id)
        }
    }

    func pair(_ code: String) async throws {
        try await Core.call("fleet_add_agent", ["address": "", "code": code])
        await refresh()
    }

    func rename(_ id: String, _ name: String) async {
        await perform([id]) { try await Core.call("fleet_rename", ["id": id, "name": name]) }
    }

    func remove(_ id: String) async {
        do {
            try await Core.call("fleet_remove", ["id": id])
            rows.removeAll { $0.id == id }
            reads[id] = nil
            months[id] = nil
            for a in Activity<PauseAttributes>.activities where a.attributes.device == id {
                await a.end(nil, dismissalPolicy: .immediate)
            }
        } catch {
            failure = error.localizedDescription
        }
    }

    /// Look again at once for the computers that don't answer.
    func retry() async {
        _ = try? await Core.call("fleet_refresh")
        await refresh()
    }

    // MARK: - The month

    static func monthKey(_ date: Date) -> String {
        let c = Calendar.current.dateComponents([.year, .month], from: date)
        return String(format: "%04d-%02d", c.year ?? 0, c.month ?? 0)
    }

    /// As the desktop's Earnings: days from the 60-day series (one bucket a day), valued at
    /// that period's average price; the month's totals are the engine's own sums.
    func loadMonth(_ first: Date) async {
        let ids = rows.filter(\.online).map(\.id)
        await withTaskGroup(of: Void.self) { group in
            for id in ids { group.addTask { await self.loadMonth(first, of: id) } }
        }
    }

    private func loadMonth(_ first: Date, of id: String) async {
        let calendar = Calendar.current
        guard let end = calendar.date(byAdding: .month, value: 1, to: first) else { return }
        let (start, to) = (first.timeIntervalSince1970, end.timeIntervalSince1970)
        async let long = Core.engine(
            id, "get_stats", ["rangeSecs": 60 * 86_400, "to": Int(to)], as: StatsReport.self)
        async let short = Core.engine(
            id, "get_stats", ["rangeSecs": Int(to - start), "to": Int(to)], as: StatsReport.self)
        async let past = try? Core.call(
            "fleet_controller",
            [
                "id": id, "cmd": "fleet_history",
                "args": ["id": "local", "rangeSecs": 62 * 86_400] as [String: Any],
            ], as: History.self)
        guard let (l, s) = try? await (long, short) else { return }
        var month = Month()
        month.total = .init(revenue: s.earnings.netValue ?? 0, cost: s.earnings.energyCost ?? 0)
        month.priced = s.earnings.energyCost != nil
        let btc = l.series.reduce(0) { $0 + $1.userBtc }
        let wh = l.series.reduce(0) { $0 + ($1.energyWh ?? 0) }
        // The middle of a bucket: an hour's shift of the clocks stays on the right day.
        for p in l.series where p.ts + 43_200 >= start {
            let day = calendar.component(.day, from: Date(timeIntervalSince1970: p.ts + 43_200))
            month.days[day] = .init(
                revenue: btc > 0 ? p.userBtc / btc * (l.earnings.netValue ?? 0) : 0,
                cost: wh > 0 ? (p.energyWh ?? 0) / wh * (l.earnings.energyCost ?? 0) : 0)
        }
        if let past = await past {
            let worth = Dictionary(
                past.points.map { ($0.ts, $0.revenueDay ?? 0) }, uniquingKeysWith: { a, _ in a })
            for (ts, coin) in past.coins where ts >= start && ts < to {
                let day = calendar.component(.day, from: Date(timeIntervalSince1970: ts))
                month.coins[day, default: [:]][coin, default: 0] += max(worth[ts] ?? 0, 1e-6)
            }
            month.coins = month.coins.mapValues { shares in
                let sum = shares.values.reduce(0, +)
                return shares.mapValues { $0 / sum }
            }
        }
        months[id, default: [:]][Self.monthKey(first)] = month
    }

    // MARK: - Kept between launches

    private nonisolated struct Cache: Codable {
        var rows: [DeviceRow]
        var reads: [String: Read]
        var months: [String: [String: Month]]
    }
    private static var cacheFile: URL { Core.folder.appending(path: "last-seen.json") }

    private func saveCache() {
        let cache = Cache(rows: rows, reads: reads, months: months)
        try? JSONEncoder().encode(cache).write(to: Self.cacheFile, options: .atomic)
    }

    private func loadCache() {
        guard let data = try? Data(contentsOf: Self.cacheFile),
            let cache = try? JSONDecoder().decode(Cache.self, from: data)
        else { return }
        rows = cache.rows.map { row in
            var row = row
            row.conn = "connecting"
            row.issue = nil
            return row
        }
        (reads, months, ready) = (cache.reads, cache.months, !cache.rows.isEmpty)
    }

    // MARK: - Lock screen

    /// The day for the widgets.
    private func publish() {
        let days = days
        let sums = days.compactMap { d in d.total.flatMap { convert($0, from: d.currency) } }
        Snapshot(
            date: now, today: sums.isEmpty ? nil : signed(sums.reduce(0, +)),
            working: days.count { $0.state == .running }, computers: days.count,
            lanes: days.map(\.lanes)
        ).save()
        WidgetCenter.shared.reloadAllTimelines()
    }

    /// The pause on the lock screen says what the computer says: started, moved or ended,
    /// from this phone or from anywhere else.
    private func syncPause(_ id: String) async {
        guard let day = day(id), day.row.online else { return }
        let shown = Activity<PauseAttributes>.activities.filter { $0.attributes.device == id }
        guard case .pausedUntil(let ends) = day.state else {
            for a in shown { await a.end(nil, dismissalPolicy: .immediate) }
            return
        }
        let content = ActivityContent(state: PauseAttributes.ContentState(ends: ends), staleDate: ends)
        if let a = shown.first {
            if abs(a.content.state.ends.timeIntervalSince(ends)) > 30 { await a.update(content) }
        } else if UIApplication.shared.applicationState == .active {
            let pause = PauseAttributes(
                device: id, name: day.row.name, coin: day.coin, began: .now, mined: day.lanes)
            _ = try? Activity.request(attributes: pause, content: content)
        }
    }

    /// iOS runs this in the background, on its own: open, resume, close again.
    private func resumeFromLockScreen(_ id: String) async throws {
        let alone = loop == nil
        if alone { await open() }
        do {
            try await Core.engine(id, "start_mining")
            for a in Activity<PauseAttributes>.activities where a.attributes.device == id {
                await a.end(nil, dismissalPolicy: .immediate)
            }
        } catch {
            if alone, loop == nil { await Core.close() }
            throw error
        }
        if alone, loop == nil { await Core.close() }
    }

    /// Every now and then, when iOS allows it: is everything still well?
    func checkInBackground() async {
        guard loop == nil else { return }
        let before = Dictionary(uniqueKeysWithValues: rows.map { ($0.id, $0.lastSeen ?? 0) })
        let since = UserDefaults.standard.double(forKey: "checked")
        var told = Set(UserDefaults.standard.stringArray(forKey: "offline") ?? [])
        await open()
        // The time to reach them, relays included; iOS gives about 30 seconds in all.
        for _ in 0..<8 {
            try? await Task.sleep(for: .seconds(2))
            await refresh()
            if !rows.isEmpty, rows.allSatisfy({ $0.online && !loading.contains($0.id) }) { break }
        }
        // Opened by the person meanwhile: the screen tells the rest.
        guard loop == nil, !Task.isCancelled else { return }
        for row in rows {
            if row.online {
                told.remove(row.id)
                let alerts = reads[row.id]?.status?.alerts ?? []
                for a in alerts where a.level != "info" && a.ts > since && since > 0 {
                    let event = FleetEvent(id: 0, ts: a.ts, level: a.level, code: a.code, detail: a.detail)
                    if let text = event.text { notify(row, title: row.name, text) }
                }
            } else if before[row.id] ?? 0 > 0, told.insert(row.id).inserted {
                notify(
                    row, title: String(localized: "\(row.name) is offline"),
                    String(localized: "Check that it is on and connected to the Internet."))
            }
        }
        UserDefaults.standard.set(Date.now.timeIntervalSince1970, forKey: "checked")
        UserDefaults.standard.set(Array(told), forKey: "offline")
        saveCache()
        publish()
        await Core.close()
    }

    private func notify(_ row: DeviceRow, title: String, _ text: String) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = text
        content.sound = .default
        content.threadIdentifier = row.id
        UNUserNotificationCenter.current().add(
            UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
    }
}

/// "€", "£", "zł": a currency's own sign.
func symbol(_ currency: String) -> String {
    let format = NumberFormatter()
    format.locale = Locale(identifier: "en_US")
    format.numberStyle = .currency
    format.currencyCode = currency
    return format.currencySymbol
}

func money(_ value: Double, _ currency: String, signed: Bool = false) -> String {
    let format = NumberFormatter()
    format.numberStyle = .currency
    format.currencyCode = currency
    let digits = format.maximumFractionDigits // none for yen, 3 for dinars
    // Below half a cent it reads zero: no sign on it.
    let v = abs(value) < 0.5 / pow(10, Double(digits)) ? 0 : value
    let style = FloatingPointFormatStyle<Double>.Currency(code: currency)
        .presentation(.narrow).precision(.fractionLength(digits))
    return v.formatted(signed ? style.sign(strategy: .always(showZero: false)) : style)
}
