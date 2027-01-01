import Foundation

/// What the app and its extensions share: settings in the App Group's defaults, and the store's
/// location in the App Group container.
// UserDefaults is documented as thread-safe, but isn't marked Sendable in the SDK.
public struct Preferences: @unchecked Sendable {
    public static let appGroup = "group.com.madpilot.mem"

    public let defaults: UserDefaults

    public init(defaults: UserDefaults) {
        self.defaults = defaults
    }

    public static let shared = Preferences(defaults: UserDefaults(suiteName: appGroup) ?? .standard)

    public var server: URL? {
        get { defaults.url(forKey: "server") }
        nonmutating set { defaults.set(newValue, forKey: "server") }
    }

    /// The server's ID for this install's push registration.
    public var deviceId: String? {
        get { defaults.string(forKey: "deviceId") }
        nonmutating set { defaults.set(newValue, forKey: "deviceId") }
    }

    /// This install's HLC node ID. Fixed for the life of the install, so two devices never share
    /// one and their stamps never tie.
    public var nodeId: String {
        if let existing = defaults.string(forKey: "nodeId") {
            return existing
        }
        let alphabet = Array("0123456789abcdefghijklmnopqrstuvwxyz")
        let fresh = String((0..<12).map { _ in alphabet.randomElement()! })
        defaults.set(fresh, forKey: "nodeId")
        return fresh
    }

    /// Where the store lives: the App Group container, so the widget can read it.
    public static func storeURL() throws -> URL {
        let directory =
            FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)
            ?? URL.applicationSupportDirectory
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        return directory.appending(path: "mem.sqlite")
    }
}
