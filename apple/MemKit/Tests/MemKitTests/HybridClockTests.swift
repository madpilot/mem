import Foundation
import Synchronization
import Testing

@testable import MemKit

/// A wall clock tests set by hand.
final class FakeClock: Sendable {
    private let current: Mutex<Date>

    init(_ start: Date = Date(timeIntervalSince1970: 1_798_675_200)) {
        current = Mutex(start)
    }

    var now: @Sendable () -> Date {
        { self.current.withLock { $0 } }
    }

    func advance(by seconds: TimeInterval) {
        current.withLock { $0 = $0.addingTimeInterval(seconds) }
    }
}

@Suite("HybridClock")
struct HybridClockTests {
    let clock = FakeClock()

    @Test("stamps with the wall clock, the counter and the node")
    func format() {
        let hlc = HybridClock(nodeId: "phone", now: clock.now)

        #expect(hlc.tick() == "0001798675200000-0000-phone")
    }

    @Test("orders stamps within the same millisecond by counter")
    func sameMillisecond() {
        let hlc = HybridClock(nodeId: "phone", now: clock.now)

        let first = hlc.tick()
        let second = hlc.tick()

        #expect(first < second)
        #expect(second == "0001798675200000-0001-phone")
    }

    @Test("never goes backwards when the wall clock does")
    func clockGoesBack() {
        let hlc = HybridClock(nodeId: "phone", now: clock.now)
        let first = hlc.tick()
        clock.advance(by: -10)

        #expect(hlc.tick() > first)
    }

    @Test("issues a stamp after one it observed from another device")
    func observes() {
        let hlc = HybridClock(nodeId: "phone", now: clock.now)
        let ahead = "0001798675205000-0003-watch"

        let stamp = hlc.tick(observing: [ahead])

        #expect(stamp > ahead)
        #expect(stamp.hasPrefix("0001798675205000-0004-"))
    }

    @Test("ignores an observed stamp beyond the drift limit")
    func ignoresFarFuture() {
        let hlc = HybridClock(nodeId: "phone", now: clock.now)

        let stamp = hlc.tick(observing: ["0001798679000000-0000-broken"])

        #expect(stamp == "0001798675200000-0000-phone")
    }

    @Test("matches the server's stamp for the same instant")
    func matchesServer() {
        // The server's HybridClock, given 2026-12-31T00:00:00Z and node "server", issues this.
        let hlc = HybridClock(nodeId: "server", now: clock.now)

        #expect(hlc.tick() == "0001798675200000-0000-server")
    }
}
