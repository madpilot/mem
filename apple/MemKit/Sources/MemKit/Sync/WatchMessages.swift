import Foundation

/// What the phone and the Watch say to each other over WatchConnectivity, as the property-list
/// dictionaries it carries.
public enum WatchMessages {
    /// The Watch signs in as a client of its own, so it has its own refresh token and appears on
    /// its own in the grants list.
    public static let clientId = "mem-watchos"

    /// Tokens the phone signed in for the Watch. Sent once with `transferUserInfo`, which delivers
    /// each message exactly once and in order, so a resend can never overwrite a token the Watch
    /// has since rotated.
    public struct SignIn: Codable, Equatable, Sendable {
        public var server: URL
        public var tokens: Tokens

        public init(server: URL, tokens: Tokens) {
            self.server = server
            self.tokens = tokens
        }
    }

    private static let signInKey = "signIn"
    private static let focusKey = "focusProfileId"

    public static func userInfo(_ signIn: SignIn) throws -> [String: Any] {
        [signInKey: try JSONEncoder().encode(signIn)]
    }

    public static func signIn(from userInfo: [String: Any]) -> SignIn? {
        guard let data = userInfo[signInKey] as? Data else { return nil }
        return try? JSONDecoder().decode(SignIn.self, from: data)
    }

    /// The phone's active focus profile, for the Watch to apply. Sent as the application
    /// context, where only the latest value matters.
    public static func context(focusProfileId: String?) -> [String: Any] {
        // An empty string stands for none: a property list can't hold nil.
        [focusKey: focusProfileId ?? ""]
    }

    /// The focus profile a context names. The outer optional is `nil` when the context doesn't
    /// say; the inner one is `nil` for no profile.
    public static func focusProfileId(from context: [String: Any]) -> String?? {
        guard let id = context[focusKey] as? String else { return nil }
        return .some(id.isEmpty ? nil : id)
    }
}
