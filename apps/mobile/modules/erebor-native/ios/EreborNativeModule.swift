import ExpoModulesCore
import EreborCore

/// The Rust controller (crates/erebor-mobile) for JS: `call(cmd, argsJson) -> replyJson`.
public class EreborNativeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("EreborNative")

    OnCreate {
      // Keys and the device list live here, outside iCloud backups: a restored phone
      // pairs again instead of carrying this phone's identity elsewhere.
      var dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("erebor", isDirectory: true)
      try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try? dir.setResourceValues(values)
      _ = Self.take(erebor_init(dir.path, "Erebor Mobile (\(UIDevice.current.model))"))
    }

    // Runs off the main thread: calls may wait on the network.
    AsyncFunction("call") { (cmd: String, args: String) -> String in
      Self.take(erebor_call(cmd, args))
    }
  }

  private static func take(_ p: UnsafeMutablePointer<CChar>?) -> String {
    guard let p else { return "{\"err\":\"native_failed\"}" }
    defer { erebor_free(p) }
    return String(cString: p)
  }
}
