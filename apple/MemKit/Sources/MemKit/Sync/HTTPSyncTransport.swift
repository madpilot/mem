import Foundation

/// The change feed over HTTP: `GET` and `POST /v1/changes`.
public struct HTTPSyncTransport: SyncTransport {
    /// Supplies a current access token for each request.
    public typealias AccessToken = @Sendable () async throws -> String

    private let baseURL: URL
    private let accessToken: AccessToken
    private let session: URLSession

    public init(baseURL: URL, session: URLSession = .shared, accessToken: @escaping AccessToken) {
        self.baseURL = baseURL
        self.accessToken = accessToken
        self.session = session
    }

    private struct WireChange: Codable {
        var entity: Entity
        var row: [String: JSONValue]
    }

    private struct WireOperation: Encodable {
        var entity: Entity
        var id: String
        var fields: [String: JSONValue]
        var clocks: [String: String]
    }

    private struct PushBody: Encodable {
        var operations: [WireOperation]
    }

    private struct PushResult: Decodable {
        var changes: [WireChange]
    }

    private struct PullResult: Decodable {
        var changes: [WireChange]
        var cursor: String
        var hasMore: Bool
    }

    private struct Problem: Decodable {
        var title: String?
        var detail: String?
    }

    // Keys the change feed adds to a row that aren't fields of it.
    private static let metaKeys: Set<String> = ["id", "seq", "fieldClocks"]

    public func push(_ operations: [PendingOperation]) async throws(SyncError) -> [SyncedRow] {
        let body = PushBody(
            operations: operations.map {
                WireOperation(entity: $0.entity, id: $0.rowId, fields: $0.fields, clocks: $0.clocks)
            }
        )
        let result: PushResult = try await send("POST", path: "v1/changes", body: body)
        return result.changes.compactMap(Self.syncedRow)
    }

    public func pull(since cursor: String, limit: Int) async throws(SyncError) -> ChangePage {
        let path = "v1/changes?since=\(cursor)&limit=\(limit)"
        let result: PullResult = try await send("GET", path: path, body: Optional<PushBody>.none)
        return ChangePage(
            rows: result.changes.compactMap(Self.syncedRow),
            cursor: result.cursor,
            hasMore: result.hasMore
        )
    }

    private static func syncedRow(_ change: WireChange) -> SyncedRow? {
        guard let id = change.row["id"]?.stringValue else { return nil }
        var clocks: [String: String] = [:]
        if case .object(let wire) = change.row["fieldClocks"] {
            clocks = wire.compactMapValues(\.stringValue)
        }
        return SyncedRow(
            entity: change.entity,
            id: id,
            fields: change.row.filter { !metaKeys.contains($0.key) },
            fieldClocks: clocks,
            seq: change.row["seq"]?.stringValue
        )
    }

    private func send<BODY: Encodable, RESULT: Decodable>(
        _ method: String,
        path: String,
        body: BODY?
    ) async throws(SyncError) -> RESULT {
        guard let url = URL(string: path, relativeTo: baseURL) else {
            throw .unavailable("Bad URL: \(path)")
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "accept")
        let data: Data
        let response: URLResponse
        do {
            request.setValue(
                "Bearer \(try await accessToken())", forHTTPHeaderField: "authorization")
            if let body {
                request.setValue("application/json", forHTTPHeaderField: "content-type")
                request.httpBody = try JSONEncoder().encode(body)
            }
            (data, response) = try await session.data(for: request)
        } catch AuthError.signedOut {
            throw .unauthorized
        } catch {
            throw .unavailable(String(describing: error))
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        switch status {
        case 200..<300:
            do {
                return try JSONDecoder().decode(RESULT.self, from: data)
            } catch {
                throw .unavailable("The server's response didn't decode: \(error)")
            }
        case 401:
            throw .unauthorized
        case 410:
            throw .gone
        // A missing scope never fixes itself, so it's treated like a malformed write.
        case 400, 403:
            let problem = try? JSONDecoder().decode(Problem.self, from: data)
            throw .rejected(problem?.detail ?? problem?.title ?? "HTTP \(status)")
        default:
            throw .unavailable("HTTP \(status)")
        }
    }
}
