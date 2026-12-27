import Foundation

/// A failure as the core names it ("unreachable"), said in the user's words.
nonisolated struct CoreError: LocalizedError {
    let code: String
    var errorDescription: String? { 
        // "bad_argument:config" and the like: the part before the colon names it.
        desktopText("err.\(code)") ?? desktopText("err.\(code.prefix { $0 != ":" })") ?? code
    }
}

/// The Rust controller (`bridge/`): the same one as the desktop app's.
enum Core {
    nonisolated private static let queue = DispatchQueue(
        label: "erebor.core", qos: .userInitiated, attributes: .concurrent)

    static let folder: URL = {
        var url = URL.applicationSupportDirectory.appending(path: "Erebor")
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        // The key computers trust stays on this phone.
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
        return url
    }()

    static func open(name: String) async throws {
        let dir = folder.path(percentEncoded: false)
        let error: String? = await run {
            guard let e = erebor_open(dir, name) else { return nil }
            defer { erebor_free(e) }
            return String(cString: e)
        }
        if let error { throw CoreError(code: error) }
    }

    static func close() async {
        await run { erebor_close() }
    }

    @discardableResult
    static func call<T: Decodable>(
        _ cmd: String, _ args: [String: Any] = [:], as: T.Type = Nothing.self
    ) async throws -> T {
        let text = String(decoding: try JSONSerialization.data(withJSONObject: args), as: UTF8.self)
        let data = await run {
            let r = erebor_call(cmd, text)
            defer { erebor_free(r) }
            return Data(bytes: r, count: strlen(r))
        }
        return try JSONDecoder().decode(Reply<T>.self, from: data).value.get()
    }

    /// An engine command on one computer, as its own Erebor would run it.
    @discardableResult
    static func engine<T: Decodable>(
        _ id: String, _ cmd: String, _ args: [String: Any] = [:], as type: T.Type = Nothing.self
    ) async throws -> T {
        try await call("fleet_engine", ["id": id, "cmd": cmd, "args": args], as: type)
    }

    /// The computer's whole settings, untouched: what this app doesn't know must survive.
    static func rawConfig(_ id: String) async throws -> [String: Any] {
        let raw = try await engine(id, "get_config", as: Raw.self)
        return raw.value as? [String: Any] ?? [:]
    }

    nonisolated private static func run<T: Sendable>(_ work: @escaping @Sendable () -> T) async -> T {
        await withCheckedContinuation { done in
            queue.async { done.resume(returning: work()) }
        }
    }
}

nonisolated struct Nothing: Decodable {
    init(from decoder: Decoder) {}
}

private nonisolated struct Reply<T: Decodable>: Decodable {
    let value: Result<T, CoreError>
    enum Key: CodingKey { case ok, err }
    struct Coded: Decodable { let code: String }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        if c.contains(.err) {
            let code =
                (try? c.decode(String.self, forKey: .err))
                ?? (try? c.decode(Coded.self, forKey: .err))?.code
            value = .failure(CoreError(code: code ?? "unknown"))
        } else {
            value = .success(try c.decode(T.self, forKey: .ok))
        }
    }
}

/// Any JSON, as Foundation objects.
nonisolated struct Raw: Decodable {
    let value: Any

    init(from decoder: Decoder) throws {
        if let c = try? decoder.container(keyedBy: Name.self) {
            value = try Dictionary(
                uniqueKeysWithValues: c.allKeys.map {
                    ($0.stringValue, try c.decode(Raw.self, forKey: $0).value)
                })
        } else if var c = try? decoder.unkeyedContainer() {
            var all: [Any] = []
            while !c.isAtEnd { all.append(try c.decode(Raw.self).value) }
            value = all
        } else {
            let c = try decoder.singleValueContainer()
            if c.decodeNil() {
                value = NSNull()
            } else if let b = try? c.decode(Bool.self) {
                value = b
            } else if let i = try? c.decode(Int64.self) {
                value = i
            } else if let d = try? c.decode(Double.self) {
                value = d
            } else {
                value = try c.decode(String.self)
            }
        }
    }

    struct Name: CodingKey {
        let stringValue: String
        var intValue: Int? { nil }
        init(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { nil }
    }
}
