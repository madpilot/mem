import Foundation

/// The realtime stream over `URLSessionWebSocketTask`.
public struct WebSocketConnector: ChangeStreamConnector {
    private let url: URL
    private let session: URLSession

    public init(server: URL, session: URLSession = .shared) {
        var components = URLComponents(
            url: server.appending(path: "v1/changes/stream"), resolvingAgainstBaseURL: false)!
        components.scheme = components.scheme == "http" ? "ws" : "wss"
        url = components.url!
        self.session = session
    }

    private struct Message: Decodable {
        var type: String
        var seq: String
    }

    public func run(
        accessToken: String, onChanged: @escaping @Sendable (String) async -> Void
    ) async -> StreamEnd {
        var request = URLRequest(url: url)
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "authorization")
        let task = session.webSocketTask(with: request)
        task.resume()
        var connected = false
        // URLSession answers the server's pings itself.
        while !Task.isCancelled {
            do {
                let frame = try await withTaskCancellationHandler {
                    try await task.receive()
                } onCancel: {
                    task.cancel(with: .goingAway, reason: nil)
                }
                connected = true
                guard case .string(let text) = frame,
                    let message = try? JSONDecoder().decode(Message.self, from: Data(text.utf8)),
                    message.type == "changed"
                else { continue }
                await onChanged(message.seq)
            } catch {
                return Self.end(of: task, connected: connected)
            }
        }
        task.cancel(with: .goingAway, reason: nil)
        return .dropped(connected: connected)
    }

    static func end(of task: URLSessionWebSocketTask, connected: Bool) -> StreamEnd {
        switch task.closeCode.rawValue {
        case 4001: return .expired(connected: connected)
        case 4003: return .revoked
        default: break
        }
        // A refused upgrade never opens, so the close code is empty; the HTTP status says why.
        switch (task.response as? HTTPURLResponse)?.statusCode {
        case 401: return .expired(connected: connected)
        case 403: return .revoked
        default: return .dropped(connected: connected)
        }
    }
}
