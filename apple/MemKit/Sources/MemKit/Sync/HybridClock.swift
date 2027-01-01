import Foundation
import Synchronization

/// A hybrid logical clock that stamps field writes for sync. Stamps look like
/// `<16-digit ms>-<4-hex counter>-<node>`, and compare correctly as plain strings, so the server,
/// the phone and the Watch all agree on which write is later.
public final class HybridClock: Sendable {
    /// How far ahead of the wall clock an observed stamp may be and still count. The server
    /// refuses stamps further ahead than this.
    public static let maxDrift: TimeInterval = 60

    private struct Stamp: Comparable {
        var ms: Int64
        var counter: Int

        static func < (lhs: Stamp, rhs: Stamp) -> Bool {
            lhs.ms == rhs.ms ? lhs.counter < rhs.counter : lhs.ms < rhs.ms
        }
    }

    private static let maxCounter = 0xffff

    private let nodeId: String
    private let now: @Sendable () -> Date
    private let last = Mutex(Stamp(ms: 0, counter: 0))

    /// - Parameters:
    ///   - nodeId: 4 to 32 lowercase letters and digits, unique to this device.
    ///   - now: The wall clock.
    public init(nodeId: String, now: @escaping @Sendable () -> Date = { Date() }) {
        precondition(
            nodeId.wholeMatch(of: /[0-9a-z]{4,32}/) != nil,
            "An HLC node ID is 4 to 32 lowercase letters and digits."
        )
        self.nodeId = nodeId
        self.now = now
    }

    /// Issues a stamp later than the wall clock, every stamp this clock issued before, and each of
    /// `observed` that's no more than ``maxDrift`` ahead of the wall clock.
    public func tick(observing observed: some Sequence<String> = []) -> String {
        let wall = Int64((now().timeIntervalSince1970 * 1000).rounded(.down))
        let drift = Int64(Self.maxDrift * 1000)
        // Parsed outside the lock; only the comparison needs it.
        let seen = observed.compactMap(Self.parse).filter { $0.ms <= wall + drift }
        let next = last.withLock { last in
            var latest = max(last, Stamp(ms: wall, counter: -1))
            // A stamp far in the future would drag every later stamp there with it, so those are
            // ignored rather than clamped.
            for stamp in seen {
                latest = max(latest, stamp)
            }
            let next =
                latest.counter < Self.maxCounter
                ? Stamp(ms: latest.ms, counter: latest.counter + 1)
                : Stamp(ms: latest.ms + 1, counter: 0)
            last = next
            return next
        }
        let ms = String(next.ms)
        let counter = String(next.counter, radix: 16)
        return String(repeating: "0", count: 16 - ms.count) + ms + "-"
            + String(repeating: "0", count: 4 - counter.count) + counter + "-" + nodeId
    }

    private static func parse(_ stamp: String) -> Stamp? {
        guard let match = stamp.wholeMatch(of: /(\d{16})-([0-9a-f]{4})-[0-9a-z]{4,32}/),
            let ms = Int64(match.1),
            let counter = Int(match.2, radix: 16)
        else {
            return nil
        }
        return Stamp(ms: ms, counter: counter)
    }
}
