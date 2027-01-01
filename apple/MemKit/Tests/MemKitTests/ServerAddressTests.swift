import Foundation
import Testing

@testable import MemKit

@Suite("ServerAddress")
struct ServerAddressTests {
    @Test(
        "reads an address as the server's origin",
        arguments: [
            ("mem.example.com", "https://mem.example.com/"),
            ("https://mem.example.com/settings?x=1", "https://mem.example.com/"),
            ("  https://mem.example.com:8443  ", "https://mem.example.com:8443/"),
            ("http://localhost:3000", "http://localhost:3000/"),
            ("http://127.0.0.1:3000", "http://127.0.0.1:3000/"),
        ])
    func accepts(input: String, origin: String) {
        #expect(ServerAddress.parse(input)?.absoluteString == origin)
    }

    @Test(
        "refuses plain http to anything but this machine, and non-web schemes",
        arguments: ["http://mem.example.com", "ftp://mem.example.com", "", "https://"])
    func refuses(input: String) {
        #expect(ServerAddress.parse(input) == nil)
    }
}
