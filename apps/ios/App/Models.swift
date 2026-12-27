import Foundation

// The parts of the core's answers this app reads (Rust serde structs, camelCase:
// `apps/desktop/src/lib/api.ts` has them whole).

nonisolated struct FleetList: Decodable {
    var devices: [DeviceRow]
}

nonisolated struct DeviceRow: Codable, Identifiable, Equatable {
    struct Capability: Codable, Equatable {
        var supported: Bool
        var reason: String?
    }
    struct Actions: Codable, Equatable {
        var start: Capability
        var stop: Capability
    }
    struct Issue: Codable, Equatable {
        var level: String
        var code: String
        var value: Double?
    }

    var id: String
    var name: String
    var conn: String
    var mining: String
    var error: String?
    var hardware: String
    var version: String?
    var coin: String?
    var hashrate: Double?
    var tempC: Double?
    var maxTempC: Double?
    var powerW: Double?
    var revenueDay: Double?
    var energyPrice: Double?
    var currency: String
    var lastSeen: Double?
    var actions: Actions
    var issue: Issue?

    var online: Bool { conn == "online" }

    /// The graphics card, without its maker; the processor when there is none.
    var chip: String {
        let chips = hardware.components(separatedBy: " · ")
        return (chips.count > 1 ? chips[1] : chips[0])
            .replacing(#/^(NVIDIA|AMD|Intel(\(R\))?)\s+/#, with: "")
    }
}

nonisolated struct Status: Codable {
    struct Coin: Codable {
        var id: String
        var name: String
        var device: String
    }
    struct Projection: Codable {
        var valuePerDay: Double?
        var energyCostPerDay: Double?
    }
    struct Rates: Codable {
        var eur: Double
        var usd: Double
        /// One bitcoin in every currency; older computers only say the two above.
        var rates: [String: Double]?

        func price(_ currency: String) -> Double? {
            let known = ["EUR": eur, "USD": usd][currency] ?? rates?[currency]
            return known.flatMap { $0 > 0 ? $0 : nil }
        }
    }
    struct Market: Codable {
        var btc: Rates?
    }
    struct Mined: Codable {
        var coin: String
        var amount: Double
    }
    struct Alert: Codable {
        var ts: Double
        var level: String
        var code: String
        var detail: String?
    }
    struct Stats: Codable {
        var hashrate10s: Double?
    }
    struct Job: Codable {
        var progress: Double
        var done: Bool
    }

    var state: String
    var error: String?
    var stats: Stats?
    var sessionStarted: Double?
    var market: Market
    var job: Job?
    var alerts: [Alert]
    var startBlocker: String?
    var coin: Coin
    var projection: Projection?
    var mined: [Mined]
    var minedBtc: Double?
    var held: String?
    var energyPrice: Double?
    var resumeInSecs: Double?
    var rulesOffSecs: Double?

    var isOn: Bool { state == "running" || state == "paused" || held != nil }
}

nonisolated struct Config: Codable, Equatable {
    struct Performance: Codable, Equatable {
        var preset: String
        var customThreadsPercent: Double
        var gpuPreset: String?
        var customGpuPercent: Double?
        var idleMinutes: Int?
    }
    struct Safety: Codable, Equatable {
        var maxTempC: Double
    }
    struct Band: Codable, Equatable {
        var startMinute: Int
        var endMinute: Int
        var days: [Bool]
        var price: Double
    }
    struct Dynamic: Codable, Equatable {
        var enabled: Bool
    }
    struct Energy: Codable, Equatable {
        var pricePerKwh: Double?
        var currency: String?
        var bands: [Band]
        var dynamic: Dynamic?
        var stopIfUnprofitable: Bool
        var minProfitPerDay: Double
    }
    struct Schedule: Codable, Equatable {
        var enabled: Bool
        var startMinute: Int
        var endMinute: Int
        var days: [Bool]
    }

    var coin: String
    var wallet: String?
    var performance: Performance
    var safety: Safety
    var energy: Energy
    var schedule: Schedule

    /// How hard the chip works, in percent (engine `Performance::launch`).
    func share(gpu: Bool) -> Double {
        let preset = gpu ? performance.gpuPreset ?? "performance" : performance.preset
        switch preset {
        case "eco": return 25
        case "balanced": return 50
        case "custom":
            return (gpu ? performance.customGpuPercent : performance.customThreadsPercent) ?? 100
        default: return 100
        }
    }
}

nonisolated struct StatsReport: Codable {
    struct Earnings: Codable {
        var netValue: Double?
        var energyCost: Double?
        var netProfit: Double?
    }
    struct Point: Codable {
        var ts: Double
        var hashrate: Double?
        var userBtc: Double
        var energyWh: Double?
    }
    var from: Double
    var to: Double
    var earnings: Earnings
    var series: [Point]
}

nonisolated struct History: Codable {
    struct Point: Codable {
        var ts: Double
        var revenueDay: Double?
    }
    struct Speed: Codable {
        var ts: Double
        var hashrate: Double
    }
    var bucketSecs: Double
    var points: [Point]
    var hashrate: [String: [Speed]]

    /// The coin mined at each bucket, oldest first: speeds are kept by algorithm.
    var coins: [(ts: Double, coin: String)] {
        let coin = ["pearlhash": "PRL", "octopus": "CFX", "rx/0": "XMR", "quantus": "QUANTUS"]
        return hashrate.flatMap { algo, list in
            list.compactMap { p in
                guard p.hashrate > 0, let c = coin[algo.lowercased()] else { return nil }
                return (p.ts, c)
            }
        }
        .sorted { $0.0 < $1.0 }
    }
}

nonisolated struct Readings: Decodable {
    struct Sample: Decodable {
        var power: Double?
        var hash: Double?
    }
    var readings: [Sample]
}

nonisolated struct CoinOption: Decodable, Identifiable {
    var coin: Status.Coin
    var blocker: String?
    var valuePerDay: Double?
    var netPerDay: Double?
    var id: String { coin.id }
}

nonisolated struct OpResult: Decodable {
    var name: String
    var error: String?
}

nonisolated struct FleetEvent: Codable, Identifiable {
    var id: Int
    var ts: Double
    var deviceId: String?
    var deviceName: String?
    var level: String
    var code: String
    var detail: String?

    /// In words, or nil for what the screen already shows (as `lib/alerts.ts`).
    var text: String? {
        let detail = detail ?? ""
        switch code {
        case "mining_started", "devfee_started", "devfee_ended": return nil
        case "switch_failed_restarting" where detail == "hot_switch_unsupported": return nil
        case "mining_stopped":
            let quiet = [
                "user", "config_changed", "mode_changed", "app_exit", "agent_exit", "data_deleted",
                "overheat",
            ]
            if quiet.contains(detail) { return nil }
            return desktopText(
                detail == "schedule" ? "alert.mining_stopped.schedule" : "alert.mining_stopped")
        default:
            let percent = detail.firstMatch(of: #/(\d+)\s*%/#).map { String($0.1) } ?? ""
            let vars = ["d": detail, "p": percent]
            return desktopText("fleet.ev.\(code)", vars) ?? desktopText("alert.\(code)", vars)
                ?? desktopText("alert.unknown")
        }
    }
}

/// `new` over `old`, key by key, as the changes to make on the computer's own copy:
/// a setting changed there in the meantime, or unknown here, stays as it is.
nonisolated func changes(from old: Config, to new: Config) throws -> [String: Any] {
    func object(_ c: Config) throws -> [String: Any] {
        try JSONSerialization.jsonObject(with: JSONEncoder().encode(c)) as? [String: Any] ?? [:]
    }
    func diff(_ a: [String: Any], _ b: [String: Any]) -> [String: Any] {
        var out: [String: Any] = [:]
        for key in Set(a.keys).union(b.keys) {
            // An optional turned off is left out by the encoder: on the computer it is null.
            guard let to = b[key] else {
                out[key] = NSNull()
                continue
            }
            if let x = a[key] as? [String: Any], let y = to as? [String: Any] {
                let inner = diff(x, y)
                if !inner.isEmpty { out[key] = inner }
            } else if !((a[key] as? NSObject)?.isEqual(to) ?? false) {
                out[key] = to
            }
        }
        return out
    }
    return diff(try object(old), try object(new))
}

nonisolated func merge(_ patch: [String: Any], into base: [String: Any]) -> [String: Any] {
    base.merging(patch) { old, new in
        if let old = old as? [String: Any], let new = new as? [String: Any] {
            return merge(new, into: old)
        }
        return new
    }
}

/// A sentence the desktop app already has (`strings.mjs` copies them); nil when unknown.
nonisolated func desktopText(_ key: String, _ vars: [String: String] = [:]) -> String? {
    let text = Bundle.main.localizedString(forKey: key, value: "", table: "Desktop")
    guard !text.isEmpty, text != key else { return nil }
    return vars.reduce(text) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
}
