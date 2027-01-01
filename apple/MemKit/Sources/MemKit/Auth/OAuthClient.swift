import Foundation

/// The authorization code flow with PKCE against a mem server, for a public native client.
public struct OAuthClient: Sendable {
    /// Sends one HTTP request. A seam for tests; the default is `URLSession.shared`.
    public typealias Send = @Sendable (URLRequest) async throws -> (Data, URLResponse)

    /// Each platform signs in as its own client, so the server's grants list names the device.
    #if os(macOS)
        public static let appClientId = "mem-macos"
    #else
        public static let appClientId = "mem-ios"
    #endif
    public static let appRedirectURI = URL(string: "au.id.eftos.myles.mem:/oauth/callback")!
    public static let appScope = "tasks:read tasks:write categories:write"

    public let server: URL
    public let clientId: String
    public let redirectURI: URL
    private let send: Send

    public init(
        server: URL,
        clientId: String = OAuthClient.appClientId,
        redirectURI: URL = OAuthClient.appRedirectURI,
        send: @escaping Send = { try await URLSession.shared.data(for: $0) }
    ) {
        self.server = server
        self.clientId = clientId
        self.redirectURI = redirectURI
        self.send = send
    }

    /// The page to open in the browser to start signing in.
    public func authorizationURL(
        pkce: PKCE, state: String, scope: String = OAuthClient.appScope
    ) -> URL {
        var components = URLComponents(
            url: server.appending(path: "oauth/auth"), resolvingAgainstBaseURL: false)!
        components.queryItems = [
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "redirect_uri", value: redirectURI.absoluteString),
            URLQueryItem(name: "scope", value: scope),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "code_challenge", value: pkce.challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
        ]
        return components.url!
    }

    /// The authorization code from the URL the browser redirected to.
    public func code(from callback: URL, state: String) throws(AuthError) -> String {
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let value = { (name: String) in items.first { $0.name == name }?.value }
        // A mismatched state means the redirect didn't come from the sign-in this client started.
        guard value("state") == state else {
            throw .refused("The sign-in response didn't match the request.")
        }
        if let error = value("error") {
            throw .refused(value("error_description") ?? error)
        }
        guard let code = value("code") else {
            throw .refused("The sign-in response had no authorization code.")
        }
        return code
    }

    public func exchange(code: String, pkce: PKCE, now: Date = Date()) async throws(AuthError)
        -> Tokens
    {
        try await token(
            [
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": redirectURI.absoluteString,
                "client_id": clientId,
                "code_verifier": pkce.verifier,
            ], now: now)
    }

    /// Swaps a refresh token for new tokens. The old refresh token is spent: presenting it again
    /// revokes the whole grant.
    public func refresh(_ refreshToken: String, now: Date = Date()) async throws(AuthError)
        -> Tokens
    {
        try await token(
            ["grant_type": "refresh_token", "refresh_token": refreshToken, "client_id": clientId],
            now: now)
    }

    private struct TokenResponse: Decodable {
        var access_token: String
        var refresh_token: String
        var expires_in: Double
    }

    private struct ErrorResponse: Decodable {
        var error: String
        var error_description: String?
    }

    private func token(_ form: [String: String], now: Date) async throws(AuthError) -> Tokens {
        var request = URLRequest(url: server.appending(path: "oauth/token"))
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "content-type")
        request.setValue("application/json", forHTTPHeaderField: "accept")
        var body = URLComponents()
        body.queryItems = form.sorted { $0.key < $1.key }.map {
            URLQueryItem(name: $0.key, value: $0.value)
        }
        // URLComponents leaves "+" alone, which a form body would read as a space.
        request.httpBody = Data(
            (body.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B").utf8)

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await send(request)
        } catch {
            throw .unavailable(error.localizedDescription)
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let decoder = JSONDecoder()
        if status == 200, let tokens = try? decoder.decode(TokenResponse.self, from: data) {
            return Tokens(
                accessToken: tokens.access_token,
                refreshToken: tokens.refresh_token,
                expiresAt: now.addingTimeInterval(tokens.expires_in))
        }
        guard let problem = try? decoder.decode(ErrorResponse.self, from: data) else {
            throw .unavailable("The server answered \(status) without an OAuth response.")
        }
        // invalid_grant: the code or refresh token is spent, expired or revoked.
        if problem.error == "invalid_grant" {
            throw .signedOut
        }
        throw .refused(problem.error_description ?? problem.error)
    }
}
