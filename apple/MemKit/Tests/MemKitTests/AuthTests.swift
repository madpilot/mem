import Foundation
import Testing

@testable import MemKit

private let server = URL(string: "https://mem.test/")!
private let start = Date(timeIntervalSince1970: 1_798_675_200)

@Suite("PKCE")
struct PKCETests {
    @Test("derives the RFC 7636 appendix B challenge")
    func knownAnswer() {
        let pkce = PKCE(verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")

        #expect(pkce.challenge == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    }

    @Test("makes a 43-character URL-safe verifier")
    func random() {
        let verifier = PKCE.random().verifier

        #expect(verifier.count == 43)
        #expect(verifier.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" })
    }
}

@Suite("OAuthClient")
struct OAuthClientTests {
    @Test("asks for the app's scopes with an S256 challenge")
    func authorizationURL() throws {
        let client = OAuthClient(server: server)
        let pkce = PKCE(verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")

        let url = client.authorizationURL(pkce: pkce, state: "s1")

        let components = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false))
        let query = Dictionary(
            uniqueKeysWithValues: (components.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        #expect(components.path == "/oauth/auth")
        #expect(
            query == [
                "client_id": OAuthClient.appClientId, "response_type": "code",
                "redirect_uri": "au.id.eftos.myles.mem:/oauth/callback",
                "scope": "tasks:read tasks:write categories:write", "state": "s1",
                "code_challenge": "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
                "code_challenge_method": "S256",
            ])
    }

    @Suite("reading the callback")
    struct Callback {
        let client = OAuthClient(server: server)

        @Test("returns the code when the state matches")
        func matches() throws {
            let url = URL(string: "au.id.eftos.myles.mem:/oauth/callback?code=c1&state=s1")!

            #expect(try client.code(from: url, state: "s1") == "c1")
        }

        @Test("refuses a callback for another sign-in")
        func mismatch() {
            let url = URL(string: "au.id.eftos.myles.mem:/oauth/callback?code=c1&state=other")!

            #expect(throws: AuthError.self) { try client.code(from: url, state: "s1") }
        }

        @Test("reports the error the server redirected with")
        func denied() {
            let url = URL(
                string:
                    "au.id.eftos.myles.mem:/oauth/callback?error=access_denied&error_description=No%20thanks&state=s1"
            )!

            #expect(throws: AuthError.refused("No thanks")) {
                try client.code(from: url, state: "s1")
            }
        }
    }

    @Test("exchanges a code with its verifier")
    func exchange() async throws {
        let tokenServer = FakeTokenServer([.tokens(access: "a1", refresh: "r1")])
        let client = OAuthClient(server: server, send: tokenServer.send)
        let pkce = PKCE(verifier: "v+1")

        let tokens = try await client.exchange(code: "c1", pkce: pkce, now: start)

        #expect(tokens == Tokens(accessToken: "a1", refreshToken: "r1", expiresAt: start + 900))
        #expect(
            tokenServer.sentForms == [
                [
                    "grant_type": "authorization_code", "code": "c1",
                    "redirect_uri": "au.id.eftos.myles.mem:/oauth/callback",
                    "client_id": OAuthClient.appClientId,
                    "code_verifier": "v+1",
                ]
            ])
    }

    @Test("treats invalid_grant as signed out")
    func invalidGrant() async {
        let tokenServer = FakeTokenServer([.error(400, "invalid_grant")])
        let client = OAuthClient(server: server, send: tokenServer.send)

        await #expect(throws: AuthError.signedOut) { try await client.refresh("r1") }
    }

    @Test("passes on other OAuth errors")
    func otherError() async {
        let tokenServer = FakeTokenServer([.error(400, "invalid_scope")])
        let client = OAuthClient(server: server, send: tokenServer.send)

        await #expect(throws: AuthError.refused("invalid_scope happened")) {
            try await client.refresh("r1")
        }
    }

    @Test("reports a non-OAuth answer as unavailable")
    func proxyError() async {
        let tokenServer = FakeTokenServer([.init(status: 502, body: "<html>Bad gateway</html>")])
        let client = OAuthClient(server: server, send: tokenServer.send)

        await #expect(
            throws: AuthError.unavailable("The server answered 502 without an OAuth response.")
        ) {
            try await client.refresh("r1")
        }
    }
}

@Suite("AuthSession")
struct AuthSessionTests {
    func session(_ tokenServer: FakeTokenServer, _ store: MemoryTokenStore) -> AuthSession {
        AuthSession(
            client: OAuthClient(server: server, send: tokenServer.send), store: store,
            now: { start })
    }

    @Test("hands out a token that isn't about to expire without refreshing")
    func fresh() async throws {
        let tokenServer = FakeTokenServer([])
        let store = MemoryTokenStore(
            Tokens(accessToken: "a1", refreshToken: "r1", expiresAt: start + 120))

        #expect(try await session(tokenServer, store).accessToken() == "a1")
        #expect(tokenServer.sentForms.isEmpty)
    }

    @Test("refreshes a token within a minute of expiry and stores the rotated pair")
    func refreshes() async throws {
        let tokenServer = FakeTokenServer([.tokens(access: "a2", refresh: "r2")])
        let store = MemoryTokenStore(
            Tokens(accessToken: "a1", refreshToken: "r1", expiresAt: start + 30))

        #expect(try await session(tokenServer, store).accessToken() == "a2")
        #expect(
            try store.load()
                == Tokens(accessToken: "a2", refreshToken: "r2", expiresAt: start + 900))
    }

    @Test("shares one refresh between concurrent callers")
    func coalesces() async throws {
        let tokenServer = FakeTokenServer([.tokens(access: "a2", refresh: "r2")], gated: true)
        let store = MemoryTokenStore(
            Tokens(accessToken: "a1", refreshToken: "r1", expiresAt: start))
        let session = session(tokenServer, store)

        async let first = session.accessToken()
        async let second = session.accessToken()
        while tokenServer.sentForms.isEmpty { await Task.yield() }
        try await Task.sleep(for: .milliseconds(50))
        tokenServer.release()

        #expect(try await [first, second] == ["a2", "a2"])
        #expect(tokenServer.sentForms.count == 1)
    }

    @Test("signs out when the server refuses the refresh token")
    func revoked() async throws {
        let tokenServer = FakeTokenServer([.error(400, "invalid_grant")])
        let store = MemoryTokenStore(
            Tokens(accessToken: "a1", refreshToken: "r1", expiresAt: start))
        let session = session(tokenServer, store)

        await #expect(throws: AuthError.signedOut) { try await session.accessToken() }
        #expect(try store.load() == nil)
        #expect(await session.isSignedIn == false)
    }

    @Test("refreshes after the API refuses the access token")
    func invalidated() async throws {
        let tokenServer = FakeTokenServer([.tokens(access: "a2", refresh: "r2")])
        let store = MemoryTokenStore(
            Tokens(accessToken: "a1", refreshToken: "r1", expiresAt: start + 600))
        let session = session(tokenServer, store)

        try await session.invalidateAccessToken()

        #expect(try await session.accessToken() == "a2")
    }

    @Test("keeps tokens after a network failure, so the next try can refresh")
    func offline() async throws {
        let store = MemoryTokenStore(
            Tokens(accessToken: "a1", refreshToken: "r1", expiresAt: start))
        let session = AuthSession(
            client: OAuthClient(
                server: server, send: { _ in throw URLError(.notConnectedToInternet) }),
            store: store, now: { start })

        await #expect(throws: AuthError.self) { try await session.accessToken() }
        #expect(try store.load()?.refreshToken == "r1")
    }
}
