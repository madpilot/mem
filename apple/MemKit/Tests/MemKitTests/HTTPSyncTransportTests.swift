import Foundation
import Synchronization
import Testing

@testable import MemKit

/// Answers every request from a handler a test sets, and records the requests.
final class StubProtocol: URLProtocol {
    struct Reply: Sendable {
        var status: Int
        var body: String
    }

    static let reply = Mutex(Reply(status: 200, body: "{}"))
    static let requests = Mutex<[URLRequest]>([])

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        var recorded = request
        // URLSession moves the body to a stream before it reaches a URLProtocol.
        if let stream = request.httpBodyStream {
            stream.open()
            var data = Data()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let count = stream.read(&buffer, maxLength: buffer.count)
                if count <= 0 { break }
                data.append(buffer, count: count)
            }
            stream.close()
            recorded.httpBody = data
        }
        Self.requests.withLock { $0.append(recorded) }
        let reply = Self.reply.withLock { $0 }
        let response = HTTPURLResponse(
            url: request.url!, statusCode: reply.status, httpVersion: "HTTP/1.1",
            headerFields: ["content-type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(reply.body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

@Suite("HTTPSyncTransport", .serialized)
struct HTTPSyncTransportTests {
    let transport: HTTPSyncTransport

    init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        transport = HTTPSyncTransport(
            baseURL: URL(string: "https://mem.test/")!,
            session: URLSession(configuration: configuration),
            accessToken: { "token-1" }
        )
        StubProtocol.requests.withLock { $0 = [] }
    }

    func reply(_ status: Int, _ body: String) {
        StubProtocol.reply.withLock { $0 = .init(status: status, body: body) }
    }

    static let taskChange = """
        {"entity":"task","row":{"id":"t1","title":"Buy milk","priority":2,"seq":"42",
        "fieldClocks":{"title":"0001798675200000-0000-phone"},"deletedAt":null}}
        """

    @Test("pulls a page and splits each row's fields from the feed's bookkeeping")
    func pull() async throws {
        reply(200, #"{"changes":[\#(Self.taskChange)],"cursor":"42","hasMore":false}"#)

        let page = try await transport.pull(since: "7", limit: 50)

        let request = try #require(StubProtocol.requests.withLock { $0.first })
        #expect(request.url?.absoluteString == "https://mem.test/v1/changes?since=7&limit=50")
        #expect(request.value(forHTTPHeaderField: "authorization") == "Bearer token-1")
        #expect(page.cursor == "42")
        #expect(
            page.rows == [
                SyncedRow(
                    entity: .task, id: "t1",
                    fields: [
                        "title": .string("Buy milk"), "priority": .number(2), "deletedAt": .null,
                    ],
                    fieldClocks: ["title": "0001798675200000-0000-phone"], seq: "42")
            ])
    }

    @Test("pushes operations in the shape the server expects")
    func push() async throws {
        reply(200, #"{"changes":[\#(Self.taskChange)],"cursor":"42"}"#)
        let operation = PendingOperation(
            outboxId: 1, entity: .task, rowId: "t1", fields: ["title": .string("Buy milk")],
            clocks: ["title": "0001798675200000-0000-phone"])

        let rows = try await transport.push([operation])

        let request = try #require(StubProtocol.requests.withLock { $0.first })
        #expect(request.httpMethod == "POST")
        let body = try JSONDecoder().decode(JSONValue.self, from: try #require(request.httpBody))
        #expect(
            body
                == .object([
                    "operations": .array([
                        .object([
                            "entity": .string("task"), "id": .string("t1"),
                            "fields": .object(["title": .string("Buy milk")]),
                            "clocks": .object(["title": .string("0001798675200000-0000-phone")]),
                        ])
                    ])
                ]))
        #expect(rows.map(\.id) == ["t1"])
    }

    @Test("reports 410 as gone")
    func gone() async throws {
        reply(410, #"{"type":"about:blank","title":"Gone","status":410}"#)

        await #expect(throws: SyncError.gone) { try await transport.pull(since: "1", limit: 1) }
    }

    @Test("reports 400 as rejected, with the server's detail")
    func rejected() async throws {
        reply(
            400,
            #"{"type":"about:blank","title":"Bad Request","status":400,"detail":"clocks has no stamp for title."}"#
        )

        await #expect(throws: SyncError.rejected("clocks has no stamp for title.")) {
            try await transport.push([])
        }
    }

    @Test("reports 401 as unauthorized")
    func unauthorized() async throws {
        reply(401, #"{"type":"about:blank","title":"Unauthorized","status":401}"#)

        await #expect(throws: SyncError.unauthorized) {
            try await transport.pull(since: "0", limit: 1)
        }
    }

    @Test("reports having no tokens as unauthorized, without calling the server")
    func signedOut() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        let transport = HTTPSyncTransport(
            baseURL: URL(string: "https://mem.test/")!,
            session: URLSession(configuration: configuration),
            accessToken: { throw AuthError.signedOut }
        )

        await #expect(throws: SyncError.unauthorized) {
            try await transport.pull(since: "0", limit: 1)
        }
        #expect(StubProtocol.requests.withLock { $0.isEmpty })
    }
}
