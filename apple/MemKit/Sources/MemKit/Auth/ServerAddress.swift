import Foundation

/// Reads what the user typed as a server address.
public enum ServerAddress {
    private static let loopback: Set<String> = ["localhost", "127.0.0.1", "::1"]

    /// An https origin, or http on a loopback address for a development server. A bare host
    /// means https.
    public static func parse(_ text: String) -> URL? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let withScheme = trimmed.contains("://") ? trimmed : "https://\(trimmed)"
        guard var components = URLComponents(string: withScheme), let host = components.host,
            !host.isEmpty
        else { return nil }
        switch components.scheme {
        case "https":
            break
        case "http" where loopback.contains(host):
            break
        default:
            return nil
        }
        components.path = "/"
        components.query = nil
        components.fragment = nil
        return components.url
    }
}
