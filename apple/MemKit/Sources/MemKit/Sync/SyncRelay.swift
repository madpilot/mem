import Foundation

/// The change feed's calls, relayed through the phone when the Watch can't reach the server.
/// WatchConnectivity carries them as `Data`, so both ends agree on this encoding.
enum RelayRequest: Codable {
    case push([PendingOperation])
    case pull(cursor: String, limit: Int)
}

enum RelayReply<VALUE: Codable>: Codable {
    case success(VALUE)
    case failure(SyncError)
}

/// The Watch's end of the relay: each call goes to the phone, which makes it against the server.
public struct RelayedSyncTransport: SyncTransport {
    /// Delivers a request to the phone and returns its reply.
    public typealias Send = @Sendable (Data) async throws -> Data

    private let send: Send

    public init(send: @escaping Send) {
        self.send = send
    }

    public func push(_ operations: [PendingOperation]) async throws(SyncError) -> [SyncedRow] {
        try await call(.push(operations))
    }

    public func pull(since cursor: String, limit: Int) async throws(SyncError) -> ChangePage {
        try await call(.pull(cursor: cursor, limit: limit))
    }

    private func call<VALUE: Codable>(_ request: RelayRequest) async throws(SyncError) -> VALUE {
        let reply: RelayReply<VALUE>
        do {
            let data = try await send(try JSONEncoder().encode(request))
            reply = try JSONDecoder().decode(RelayReply<VALUE>.self, from: data)
        } catch {
            throw .unavailable("The phone didn't answer: \(error.localizedDescription)")
        }
        switch reply {
        case .success(let value):
            return value
        case .failure(let error):
            throw error
        }
    }
}

/// The phone's end of the relay: it makes the Watch's calls with its own access token. That's
/// safe because both devices act for the same single user.
public struct SyncRelay: Sendable {
    private let transport: (any SyncTransport)?

    /// `transport` is `nil` while the phone is signed out.
    public init(transport: (any SyncTransport)?) {
        self.transport = transport
    }

    public func answer(_ data: Data) async -> Data {
        guard let request = try? JSONDecoder().decode(RelayRequest.self, from: data) else {
            return Self.encode(RelayReply<[SyncedRow]>.failure(.rejected("Not a sync request.")))
        }
        switch request {
        case .push(let operations):
            return Self.encode(
                await Self.reply { () async throws(SyncError) in
                    try await self.server().push(operations)
                })
        case .pull(let cursor, let limit):
            return Self.encode(
                await Self.reply { () async throws(SyncError) in
                    try await self.server().pull(since: cursor, limit: limit)
                })
        }
    }

    private func server() throws(SyncError) -> any SyncTransport {
        guard let transport else { throw .unavailable("The phone isn't signed in.") }
        return transport
    }

    private static func reply<VALUE: Codable>(
        _ call: () async throws(SyncError) -> VALUE
    ) async -> RelayReply<VALUE> {
        do {
            return .success(try await call())
        } catch {
            return .failure(error)
        }
    }

    private static func encode<VALUE: Codable>(_ reply: RelayReply<VALUE>) -> Data {
        // Every type in a reply encodes: a failure here is a programming error.
        (try? JSONEncoder().encode(reply)) ?? Data()
    }
}

/// Calls the server directly, and falls back to another route when the server is unreachable.
/// Only `unavailable` falls back: the server answered any other error, so the relay would get the
/// same answer.
public struct FallbackSyncTransport: SyncTransport {
    /// The route to try next, or `nil` when there's none right now.
    public typealias Fallback = @Sendable () -> (any SyncTransport)?

    private let primary: any SyncTransport
    private let fallback: Fallback

    public init(primary: any SyncTransport, fallback: @escaping Fallback) {
        self.primary = primary
        self.fallback = fallback
    }

    public func push(_ operations: [PendingOperation]) async throws(SyncError) -> [SyncedRow] {
        do {
            return try await primary.push(operations)
        } catch .unavailable(let reason) {
            guard let fallback = fallback() else { throw .unavailable(reason) }
            return try await fallback.push(operations)
        }
    }

    public func pull(since cursor: String, limit: Int) async throws(SyncError) -> ChangePage {
        do {
            return try await primary.pull(since: cursor, limit: limit)
        } catch .unavailable(let reason) {
            guard let fallback = fallback() else { throw .unavailable(reason) }
            return try await fallback.pull(since: cursor, limit: limit)
        }
    }
}
