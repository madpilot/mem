import Foundation

/// Which APNs gateway a device token belongs to.
public enum APNsEnvironment: String, Codable, Sendable {
    case sandbox
    case production
}

/// Which app a push registration is for. APNs addresses the Watch app by its own bundle ID.
public enum DevicePlatform: String, Codable, Sendable {
    case ios
    case watchos
}

/// Registers this device for the server's silent sync pushes.
public struct DeviceRegistrar: Sendable {
    public typealias AccessToken = @Sendable () async throws -> String

    private let server: URL
    private let platform: DevicePlatform
    private let accessToken: AccessToken
    private let send: OAuthClient.Send

    public init(
        server: URL,
        platform: DevicePlatform = .ios,
        accessToken: @escaping AccessToken,
        send: @escaping OAuthClient.Send = { try await URLSession.shared.data(for: $0) }
    ) {
        self.server = server
        self.platform = platform
        self.accessToken = accessToken
        self.send = send
    }

    private struct Registration: Encodable {
        var platform: DevicePlatform
        var apnsToken: String
        var apnsEnvironment: APNsEnvironment
    }

    private struct Device: Decodable {
        var id: String
    }

    /// Registers the token and returns the device's ID. Registering a token again returns the
    /// same ID.
    public func register(token: Data, environment: APNsEnvironment) async throws(SyncError)
        -> String
    {
        let body = Registration(
            platform: platform, apnsToken: Self.hex(token), apnsEnvironment: environment)
        let data = try await request(
            "POST", path: "v1/devices", body: try? JSONEncoder().encode(body))
        guard let device = try? JSONDecoder().decode(Device.self, from: data) else {
            throw .unavailable("The server's response didn't decode.")
        }
        return device.id
    }

    public func unregister(deviceId: String) async throws(SyncError) {
        do {
            _ = try await request("DELETE", path: "v1/devices/\(deviceId)", body: nil)
        } catch .rejected {
            // Already gone, or never ours: either way it no longer gets pushes.
        }
    }

    /// APNs tokens go over the wire as lowercase hex.
    static func hex(_ token: Data) -> String {
        token.map { String(format: "%02x", $0) }.joined()
    }

    private func request(_ method: String, path: String, body: Data?) async throws(SyncError)
        -> Data
    {
        var request = URLRequest(url: server.appending(path: path))
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "accept")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "content-type")
            request.httpBody = body
        }
        let data: Data
        let response: URLResponse
        do {
            request.setValue(
                "Bearer \(try await accessToken())", forHTTPHeaderField: "authorization")
            (data, response) = try await send(request)
        } catch AuthError.signedOut {
            throw .unauthorized
        } catch {
            throw .unavailable(String(describing: error))
        }
        switch (response as? HTTPURLResponse)?.statusCode ?? 0 {
        case 200..<300:
            return data
        case 401:
            throw .unauthorized
        case 400, 403, 404:
            throw .rejected(String(decoding: data, as: UTF8.self))
        case let status:
            throw .unavailable("HTTP \(status)")
        }
    }
}
