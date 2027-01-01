import Foundation

/// What the app and its extensions share: settings in the App Group's defaults, and the store's
/// location in the App Group container.
// UserDefaults is documented as thread-safe, but isn't marked Sendable in the SDK.
public struct Preferences: @unchecked Sendable {
    public static let appGroup = "group.au.id.eftos.myles.mem"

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

    /// The time zone mem works in: what "today" means, and when floating reminders fire. The
    /// widget reads it too, so it lives here rather than in the app's own defaults.
    public var timeZone: TimeZone {
        defaults.string(forKey: "timeZone").flatMap(TimeZone.init(identifier:)) ?? .current
    }

    /// Chooses the time zone, and forgets a zone turned down earlier so moving back there asks
    /// again.
    public func setTimeZone(_ timeZone: TimeZone) {
        defaults.set(timeZone.identifier, forKey: "timeZone")
        defaults.removeObject(forKey: "declinedTimeZone")
    }

    /// Holds on to the phone's zone the first time, so that travelling later asks before
    /// switching, rather than moving every floating reminder silently.
    public func adoptTimeZoneIfUnset(_ device: TimeZone) {
        if defaults.string(forKey: "timeZone") == nil {
            defaults.set(device.identifier, forKey: "timeZone")
        }
    }

    /// The phone's zone, when it differs from the chosen one and hasn't been turned down.
    public func suggestedTimeZone(device: TimeZone) -> TimeZone? {
        guard device.identifier != timeZone.identifier,
            device.identifier != defaults.string(forKey: "declinedTimeZone")
        else { return nil }
        return device
    }

    /// Keeps the chosen zone, and stops asking about this one until the phone moves again.
    public func declineTimeZone(_ timeZone: TimeZone) {
        defaults.set(timeZone.identifier, forKey: "declinedTimeZone")
    }

    /// The focus profile the current Focus applies, written by the Focus filter. The app, widget
    /// and Siri all read it here.
    public var activeFocusProfileId: String? {
        get { defaults.string(forKey: "activeFocusProfileId") }
        nonmutating set { defaults.set(newValue, forKey: "activeFocusProfileId") }
    }

    /// When the active focus profile turned on, so the alarms it held back can be delivered once
    /// it ends.
    public var focusActivatedAt: Date? {
        get { defaults.object(forKey: "focusActivatedAt") as? Date }
        nonmutating set { defaults.set(newValue, forKey: "focusActivatedAt") }
    }

    /// Whether the phone was last inside each watched place. Kept across launches, because iOS
    /// relaunches the app in the background to report a crossing.
    public var regionStates: RegionStates {
        get {
            defaults.data(forKey: "regionStates")
                .flatMap { try? JSONDecoder().decode(RegionStates.self, from: $0) }
                ?? RegionStates()
        }
        nonmutating set {
            defaults.set(try? JSONEncoder().encode(newValue), forKey: "regionStates")
        }
    }

    /// When a sync last reached the server.
    public var lastSyncedAt: Date? {
        get { defaults.object(forKey: "lastSyncedAt") as? Date }
        nonmutating set { defaults.set(newValue, forKey: "lastSyncedAt") }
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
