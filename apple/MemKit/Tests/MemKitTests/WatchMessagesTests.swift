import Foundation
import Testing

@testable import MemKit

@Suite("Watch messages")
struct WatchMessagesTests {
    @Test("carries a sign-in to the Watch intact")
    func signIn() throws {
        let signIn = WatchMessages.SignIn(
            server: URL(string: "https://mem.example")!,
            tokens: Tokens(
                accessToken: "access", refreshToken: "refresh",
                expiresAt: Date(timeIntervalSince1970: 1_800_000_000)))

        let received = WatchMessages.signIn(from: try WatchMessages.userInfo(signIn))

        #expect(received == signIn)
    }

    @Test("ignores a message that isn't a sign-in")
    func other() {
        #expect(WatchMessages.signIn(from: ["something": "else"]) == nil)
    }

    @Test("carries the active focus profile, and none")
    func focus() {
        let on = WatchMessages.focusProfileId(from: WatchMessages.context(focusProfileId: "work"))
        let off = WatchMessages.focusProfileId(from: WatchMessages.context(focusProfileId: nil))

        #expect(on == .some("work"))
        #expect(off == .some(nil))
        #expect(WatchMessages.focusProfileId(from: [:]) == nil)
    }
}
