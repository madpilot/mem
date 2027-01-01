import Foundation
import Synchronization
import Testing

@testable import MemKit

/// Answers every request with one status and body, and records the requests.
final class FakeAPI: Sendable {
    private let requests = Mutex<[URLRequest]>([])
    private let status: Int
    private let body: String

    init(status: Int, body: String = "") {
        self.status = status
        self.body = body
    }

    var sent: [URLRequest] { requests.withLock { $0 } }

    var send: OAuthClient.Send {
        { request in
            self.requests.withLock { $0.append(request) }
            let response = HTTPURLResponse(
                url: request.url!, statusCode: self.status, httpVersion: "HTTP/1.1",
                headerFields: nil)!
            return (Data(self.body.utf8), response)
        }
    }
}

@Suite("DeviceRegistrar")
struct DeviceRegistrarTests {
    let server = URL(string: "https://mem.test/")!

    func registrar(_ api: FakeAPI) -> DeviceRegistrar {
        DeviceRegistrar(server: server, accessToken: { "token-1" }, send: api.send)
    }

    @Test("registers the token as hex for the right gateway")
    func register() async throws {
        let api = FakeAPI(
            status: 201,
            body:
                #"{"id":"d1","platform":"ios","apnsEnvironment":"sandbox","createdAt":"2027-01-01T00:00:00Z"}"#
        )

        let id = try await registrar(api).register(
            token: Data([0x00, 0xab, 0xff]), environment: .sandbox)

        #expect(id == "d1")
        let request = try #require(api.sent.first)
        #expect(request.url?.absoluteString == "https://mem.test/v1/devices")
        #expect(request.value(forHTTPHeaderField: "authorization") == "Bearer token-1")
        let body = try JSONDecoder().decode(JSONValue.self, from: try #require(request.httpBody))
        #expect(
            body
                == .object([
                    "platform": .string("ios"), "apnsToken": .string("00abff"),
                    "apnsEnvironment": .string("sandbox"),
                ]))
    }

    @Test("registers a Watch as a Watch")
    func watch() async throws {
        let api = FakeAPI(status: 201, body: #"{"id":"d2"}"#)
        let registrar = DeviceRegistrar(
            server: server, platform: .watchos, accessToken: { "token-1" }, send: api.send)

        _ = try await registrar.register(token: Data([1]), environment: .sandbox)

        let body = try JSONDecoder().decode(
            JSONValue.self, from: try #require(api.sent.first?.httpBody))
        guard case .object(let fields) = body else {
            Issue.record("The body isn't an object.")
            return
        }
        #expect(fields["platform"] == .string("watchos"))
    }

    @Test("treats a device the server no longer has as unregistered")
    func alreadyGone() async throws {
        let api = FakeAPI(status: 404)

        try await registrar(api).unregister(deviceId: "d1")

        #expect(api.sent.first?.httpMethod == "DELETE")
        #expect(api.sent.first?.url?.path == "/v1/devices/d1")
    }

    @Test("reports a refused token as unauthorized")
    func unauthorized() async {
        let api = FakeAPI(status: 401)

        await #expect(throws: SyncError.unauthorized) {
            try await registrar(api).register(token: Data([1]), environment: .production)
        }
    }
}
