import Foundation
import Testing

@testable import MemKit

@Suite("Day text")
struct DayTextTests {
    // Midday, so the day is the same in any zone the tests run in.
    let now = Date(timeIntervalSince1970: 1_798_804_800)
    var today: String { Today.localDate(of: now, in: .current) }

    func day(_ offset: Int) -> String {
        Today.localDate(of: now.addingTimeInterval(Double(offset) * 86_400), in: .current)
    }

    @Test("names yesterday, today and tomorrow")
    func near() {
        #expect(DayText.relative(day(-1), now: now) == "Yesterday")
        #expect(DayText.relative(today, now: now) == "Today")
        #expect(DayText.relative(day(1), now: now) == "Tomorrow")
    }

    @Test("gives a short date further out")
    func far() {
        let text = DayText.relative(day(-10), now: now)

        #expect(!["Yesterday", "Today", "Tomorrow"].contains(text))
        #expect(text.rangeOfCharacter(from: .decimalDigits) != nil)
    }
}

@Suite("Alarm text")
struct AlarmTextTests {
    @Test("describes a reminder relative to the do date or deadline")
    func relative() {
        #expect(
            AlarmText.describe(.relative(anchor: .doDate, offsetMinutes: -30))
                == "30 min before the do date")
        #expect(
            AlarmText.describe(.relative(anchor: .deadline, offsetMinutes: 0))
                == "At the deadline")
        #expect(
            AlarmText.describe(.relative(anchor: .doDate, offsetMinutes: 24 * 60))
                == "1 day after the do date")
    }

    @Test("describes a location reminder")
    func location() {
        #expect(
            AlarmText.describe(.location(placeId: "home", onArrival: true)) == "Arriving at a place"
        )
    }
}
