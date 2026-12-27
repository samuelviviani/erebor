// Run with `apps/ios/Checks/run.sh`: the day's logic against the desktop's own cases
// (`lib/day.test.ts`), and how a changed setting is sent. Nothing here ships.
import Foundation

func check(_ ok: Bool, _ what: String, line: Int = #line) {
    print(ok ? "ok   \(what)" : "FAIL \(what) (line \(line))")
    if !ok { failed = true }
}
var failed = false

let all = Array(repeating: true, count: 7)
let now = Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 23, hour: 12))!
let row = try JSONDecoder().decode(
    DeviceRow.self,
    from: Data(
        """
        {"id":"a","name":"pc","conn":"online","mining":"mining","hardware":"Ryzen 7 · NVIDIA GeForce RTX 4070",
        "powerW":100,"revenueDay":1.2,"currency":"EUR",
        "actions":{"start":{"supported":true},"stop":{"supported":true}}}
        """.utf8))

func config(_ edit: (inout Config) -> Void = { _ in }) -> Config {
    var c = Config(
        coin: "AUTO", wallet: nil,
        performance: .init(preset: "eco", customThreadsPercent: 50),
        safety: .init(maxTempC: 85),
        energy: .init(
            pricePerKwh: 0.2, currency: "EUR", bands: [], stopIfUnprofitable: false,
            minProfitPerDay: 0),
        schedule: .init(enabled: false, startMinute: 0, endMinute: 0, days: all))
    edit(&c)
    return c
}
func status(_ edit: (inout Status) -> Void = { _ in }) -> Status {
    var s = Status(
        state: "running", market: .init(), alerts: [],
        coin: .init(id: "PRL", name: "Pearl", device: "gpu"),
        projection: .init(valuePerDay: 1.2, energyCostPerDay: 0.48), mined: [], energyPrice: 0.2)
    edit(&s)
    return s
}
func plan(_ c: Config, _ s: Status) -> [[Double]] {
    planned(c, s, row, now: now).map { [$0.start, $0.end] }
}
func hours(_ from: Int, _ to: Int) -> Config {
    config { $0.schedule = .init(enabled: true, startMinute: from, endMinute: to, days: all) }
}

check(inWindow(all, 1380, 420, weekday: 2, minute: 60), "a window crosses midnight")
check(!inWindow(all, 1380, 420, weekday: 2, minute: 720), "and ends in the morning")
let night = Config.Band(startMinute: 1380, endMinute: 420, days: all, price: 0.1)
let banded = config { $0.energy.bands = [night] }
check(
    priceSteps { price(banded, nil, now: now, at: $0) }.map(\.price) == [0.1, 0.2, 0.1],
    "price steps")

check(plan(config(), status()) == [[720, 1440]], "on until midnight")
check(plan(config(), status { $0.state = "stopped" }) == [], "stopped stays stopped")
check(plan(config(), status { $0.held = "in_use" }) == [], "in use: no clock tells")
check(
    plan(config(), status { $0.state = "stopped"; $0.resumeInSecs = 3600 }) == [[780, 1440]],
    "back after a pause")
check(plan(hours(1380, 420), status { $0.state = "stopped" }) == [[1380, 1440]], "starts at 23")
check(plan(hours(480, 1080), status()) == [[720, 1080]], "ends with its hours")
check(plan(hours(480, 1080), status { $0.state = "stopped" }) == [], "stopped by hand")
check(plan(hours(480, 600), status { $0.rulesOffSecs = 3600 }) == [[720, 780]], "mine now")
let dear = config {
    $0.energy.bands = [.init(startMinute: 1080, endMinute: 1440, days: all, price: 0.6)]
    $0.energy.stopIfUnprofitable = true
}
check(plan(dear, status()) == [[720, 1080]], "only while it pays")
let ahead = aheadValue(
    config(), status(), row, planned(config(), status(), row, now: now), now: now)
check(abs(ahead - 0.36) < 1e-6, "value ahead, net of electricity")

func point(_ minute: Double, _ hash: Double?) -> StatsReport.Point {
    .init(ts: minute * 60, hashrate: hash, userBtc: 0)
}
let report = StatsReport(
    from: 0, to: 36_000, earnings: .init(),
    series: [point(0, 5), point(10, 5), point(20, 5), point(30, nil), point(60, 5), point(70, 5)])
check(
    minedBlocks(report, history: nil, coin: "PRL", from: 0) == [
        Block(start: 0, end: 30, coin: "PRL"), Block(start: 60, end: 80, coin: "PRL"),
    ], "blocks join restarts, split on breaks")

// A setting goes out alone: the rest of the computer's configuration is not ours to touch.
let before = config { $0.performance.idleMinutes = 5 }
var after = before
after.performance.idleMinutes = nil
after.energy.stopIfUnprofitable = true
let patch = try changes(from: before, to: after)
let raw: [String: Any] = [
    "language": "en", "performance": ["idleMinutes": 5, "gpuPowerLimitW": 120] as [String: Any],
    "energy": ["stopIfUnprofitable": false],
]
let merged = merge(patch, into: raw)
let performance = merged["performance"] as! [String: Any]
check(patch.count == 2, "only what changed is sent")
check(performance["idleMinutes"] is NSNull, "a rule turned off is null")
check(performance["gpuPowerLimitW"] as? Int == 120, "unknown settings survive")
check((merged["energy"] as! [String: Any])["stopIfUnprofitable"] as? Bool == true, "a switch")
check(try changes(from: before, to: before).isEmpty, "no change, nothing to send")
check(row.chip == "GeForce RTX 4070", "the card's name")

exit(failed ? 1 : 0)
