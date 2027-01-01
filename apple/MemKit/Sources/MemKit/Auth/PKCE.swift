import CryptoKit
import Foundation

/// A PKCE verifier and its S256 challenge (RFC 7636).
public struct PKCE: Equatable, Sendable {
    public var verifier: String
    public var challenge: String

    public init(verifier: String) {
        self.verifier = verifier
        challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URLEncoded()
    }

    /// A verifier from 32 random bytes: 43 characters, the shortest RFC 7636 allows.
    public static func random() -> PKCE {
        var generator = SystemRandomNumberGenerator()
        let bytes = (0..<32).map { _ in UInt8.random(in: .min ... .max, using: &generator) }
        return PKCE(verifier: Data(bytes).base64URLEncoded())
    }
}

extension Data {
    func base64URLEncoded() -> String {
        base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
