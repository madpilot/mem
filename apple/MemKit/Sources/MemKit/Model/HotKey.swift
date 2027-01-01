import Foundation

/// A key combination that opens quick add on the Mac while another app is in front.
public struct HotKey: Codable, Equatable, Sendable {
    public struct Modifiers: OptionSet, Codable, Equatable, Sendable {
        public let rawValue: Int

        public init(rawValue: Int) {
            self.rawValue = rawValue
        }

        public static let control = Modifiers(rawValue: 1 << 0)
        public static let option = Modifiers(rawValue: 1 << 1)
        public static let shift = Modifiers(rawValue: 1 << 2)
        public static let command = Modifiers(rawValue: 1 << 3)
    }

    /// The Mac's virtual key code, which names the key whatever the keyboard layout types.
    public var keyCode: UInt32
    public var modifiers: Modifiers
    /// The key's name as shown, such as "Space" or "A". Recorded with the shortcut because
    /// turning a key code back into a name depends on the keyboard layout.
    public var key: String

    public init(keyCode: UInt32, modifiers: Modifiers, key: String) {
        self.keyCode = keyCode
        self.modifiers = modifiers
        self.key = key
    }

    /// Control-Option-Space: Spotlight takes Command-Space and Finder's search Option-Command-
    /// Space, and nothing in macOS claims this one.
    public static let standard = HotKey(keyCode: 49, modifiers: [.control, .option], key: "Space")

    /// Without Command, Option or Control, the shortcut would take the key from every app's
    /// typing.
    public var isUsable: Bool {
        !modifiers.isDisjoint(with: [.command, .option, .control])
    }

    /// "⌃⌥Space", with the modifiers in the order Mac menus show them.
    public var symbols: String {
        let order: [(Modifiers, String)] = [
            (.control, "⌃"), (.option, "⌥"), (.shift, "⇧"), (.command, "⌘"),
        ]
        return order.filter { modifiers.contains($0.0) }.map(\.1).joined() + key
    }
}

extension Preferences {
    /// The shortcut for quick add from anywhere, or `nil` when it's turned off. Unset means the
    /// standard shortcut, so a new install has it on.
    public var quickAddHotKey: HotKey? {
        get {
            guard let data = defaults.data(forKey: "quickAddHotKey") else { return .standard }
            // Turned off is kept as empty data, because a missing value means the standard one.
            return try? JSONDecoder().decode(HotKey.self, from: data)
        }
        nonmutating set {
            let data = newValue.flatMap { try? JSONEncoder().encode($0) } ?? Data()
            defaults.set(data, forKey: "quickAddHotKey")
        }
    }
}
