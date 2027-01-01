import Foundation
import Synchronization

@testable import MemKit

/// A token endpoint that answers from a script and records the forms it was sent.
final class FakeTokenServer: Sendable {
    struct Reply: Sendable {
        var status: Int
        var body: String

        static func tokens(access: String, refresh: String, expiresIn: Int = 900) -> Self {
            Self(
                status: 200,
                body:
                    #"{"access_token":"\#(access)","refresh_token":"\#(refresh)","expires_in":\#(expiresIn),"token_type":"Bearer"}"#
            )
        }

        static func error(_ status: Int, _ error: String) -> Self {
            Self(
                status: status,
                body: #"{"error":"\#(error)","error_description":"\#(error) happened"}"#
            )
        }
    }

    private let replies: Mutex<[Reply]>
    private let forms = Mutex<[[String: String]]>([])
    /// Whether requests wait for `release()`, to overlap concurrent callers.
    private let held: Mutex<Bool>

    init(_ replies: [Reply], gated: Bool = false) {
        self.replies = Mutex(replies)
        held = Mutex(gated)
    }

    var sentForms: [[String: String]] { forms.withLock { $0 } }

    func release() { held.withLock { $0 = false } }

    var send: OAuthClient.Send {
        { request in
            let body = String(decoding: request.httpBody ?? Data(), as: UTF8.self)
            var form: [String: String] = [:]
            for item in URLComponents(string: "?\(body)")?.queryItems ?? [] {
                form[item.name] = item.value
            }
            self.forms.withLock { $0.append(form) }
            while self.held.withLock({ $0 }) {
                try await Task.sleep(for: .milliseconds(5))
            }
            // Running out of replies answers like a spent token, so an extra request fails a test
            // rather than crashing it.
            let reply =
                self.replies.withLock { $0.isEmpty ? nil : $0.removeFirst() }
                ?? .error(400, "invalid_grant")
            let response = HTTPURLResponse(
                url: request.url!, statusCode: reply.status, httpVersion: "HTTP/1.1",
                headerFields: ["content-type": "application/json"])!
            return (Data(reply.body.utf8), response)
        }
    }
}

final class MemoryTokenStore: TokenStore {
    private let tokens: Mutex<Tokens?>

    init(_ tokens: Tokens? = nil) {
        self.tokens = Mutex(tokens)
    }

    func load() throws -> Tokens? { tokens.withLock { $0 } }
    func save(_ tokens: Tokens) throws { self.tokens.withLock { $0 = tokens } }
    func clear() throws { tokens.withLock { $0 = nil } }
}
