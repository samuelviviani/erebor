import Foundation

/// The day as last seen by the app, for the lock screen widgets.
nonisolated struct Snapshot: Codable {
    var date: Date
    /// Already written out in the user's currency ("+€0.88"); nil: nothing known.
    var today: String?
    var working: Int
    var computers: Int
    var lanes: [[Lane]]

    private static let store = UserDefaults(suiteName: "group.samuelviviani.erebor")

    static func load() -> Snapshot? {
        store?.data(forKey: "day").flatMap { try? JSONDecoder().decode(Snapshot.self, from: $0) }
    }

    func save() {
        Self.store?.set(try? JSONEncoder().encode(self), forKey: "day")
    }
}

/// A stretch of the day, 0 to 1.
nonisolated struct Lane: Codable, Hashable {
    var start: Double
    var end: Double
}
