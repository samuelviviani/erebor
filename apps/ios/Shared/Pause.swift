import ActivityKit
import AppIntents
import SwiftUI

/// A computer paused from here, on the lock screen until it starts again.
nonisolated struct PauseAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var ends: Date
    }

    var device: String
    var name: String
    var coin: String?
    /// When the pause began, and the day's mined stretches before it (fractions of the day).
    var began: Date
    var mined: [Lane]
}

func dayFraction(_ date: Date) -> Double {
    let midnight = Calendar.current.startOfDay(for: date)
    return min(1, max(0, date.timeIntervalSince(midnight) / 86_400))
}

/// "Resume" on the lock screen. It runs in the app's process, which sets `run` at launch.
struct ResumeIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Resume mining"
    static let isDiscoverable = false
    @MainActor static var run: (String) async throws -> Void = { _ in }

    @Parameter(title: "Computer") var device: String

    init() {}
    init(device: String) { self.device = device }

    func perform() async throws -> some IntentResult {
        try await Self.run(device)
        return .result()
    }
}
