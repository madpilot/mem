import Foundation

/// Hands out a current access token, refreshing it when it's about to expire.
///
/// Only one process should refresh: refresh tokens rotate, and two processes presenting the same
/// one revokes the grant. The app owns the session; its extensions read the store and leave the
/// network to it.
public actor AuthSession {
    /// How long before expiry a token counts as expired, so it doesn't lapse in flight.
    static let leeway: TimeInterval = 60

    public let client: OAuthClient
    private let store: any TokenStore
    private let now: @Sendable () -> Date
    private var refreshing: Task<Tokens, any Error>?

    public init(
        client: OAuthClient, store: any TokenStore, now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.client = client
        self.store = store
        self.now = now
    }

    public var isSignedIn: Bool {
        (try? store.load()) != nil
    }

    public func signIn(code: String, pkce: PKCE) async throws {
        let tokens = try await client.exchange(code: code, pkce: pkce, now: now())
        try store.save(tokens)
    }

    public func signOut() throws {
        refreshing?.cancel()
        refreshing = nil
        try store.clear()
    }

    /// Marks the stored access token as expired, after the API refused it.
    public func invalidateAccessToken() throws {
        guard var tokens = try store.load() else { return }
        tokens.expiresAt = .distantPast
        try store.save(tokens)
    }

    public func accessToken() async throws -> String {
        guard let tokens = try store.load() else { throw AuthError.signedOut }
        if tokens.expiresAt.timeIntervalSince(now()) > Self.leeway {
            return tokens.accessToken
        }
        // Concurrent callers share one refresh: a second one would present a spent token.
        if let refreshing {
            return try await refreshing.value.accessToken
        }
        let task = Task { [client, store, now] in
            do {
                let fresh = try await client.refresh(tokens.refreshToken, now: now())
                try store.save(fresh)
                return fresh
            } catch AuthError.signedOut {
                try store.clear()
                throw AuthError.signedOut
            }
        }
        refreshing = task
        defer { refreshing = nil }
        return try await task.value.accessToken
    }
}
