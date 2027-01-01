import Foundation

/// Why the server refused a sync request.
public enum SyncError: Error, Codable, Equatable {
    /// The cursor is older than the server's purge horizon. Discard everything and start over.
    case gone
    /// The server refused the batch as malformed, with its explanation.
    case rejected(String)
    /// The access token is missing, expired or revoked.
    case unauthorized
    /// Any other failure, such as no network.
    case unavailable(String)
}

/// Talks to the change feed. The HTTP version calls the server; tests use a fake.
public protocol SyncTransport: Sendable {
    /// Sends writes in order. Returns the current state of every row they touched.
    func push(_ operations: [PendingOperation]) async throws(SyncError) -> [SyncedRow]
    /// Reads the rows written after `cursor`.
    func pull(since cursor: String, limit: Int) async throws(SyncError) -> ChangePage
}
