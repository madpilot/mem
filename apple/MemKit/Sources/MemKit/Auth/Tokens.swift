import Foundation

/// The tokens a signed-in client holds.
public struct Tokens: Codable, Equatable, Sendable {
    public var accessToken: String
    public var refreshToken: String
    public var expiresAt: Date

    public init(accessToken: String, refreshToken: String, expiresAt: Date) {
        self.accessToken = accessToken
        self.refreshToken = refreshToken
        self.expiresAt = expiresAt
    }
}

/// Why a client couldn't get an access token.
public enum AuthError: Error, Equatable {
    /// There are no tokens, or the server no longer accepts them. The user has to sign in again.
    case signedOut
    /// The server couldn't be reached, or answered with something other than OAuth.
    case unavailable(String)
    /// The server, or the user in the browser, refused the request.
    case refused(String)
}

/// Where a client keeps its tokens between launches.
public protocol TokenStore: Sendable {
    func load() throws -> Tokens?
    func save(_ tokens: Tokens) throws
    func clear() throws
}
