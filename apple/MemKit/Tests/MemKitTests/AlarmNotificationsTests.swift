import Foundation
import Testing
import UserNotifications

@testable import MemKit

@Suite("Alarm notifications")
struct AlarmNotificationsTests {
    let task = TaskItem(
        row: SyncedRow(
            entity: .task, id: "t1",
            fields: ["title": .string("Pay rent"), "notes": .string("Before noon")],
            fieldClocks: [:], seq: nil))!

    func firing(isPriority: Bool = false) -> ScheduledAlarm {
        ScheduledAlarm(
            alarmId: "a1", task: task, fireDate: Date(timeIntervalSince1970: 1_800_000_000),
            isPriority: isPriority)
    }

    @Test("names the request after the firing, so every device schedules the same one")
    func identifier() {
        let request = AlarmNotifications.request(for: firing())

        #expect(request.identifier == firing().id)
        #expect(request.content.title == "Pay rent")
        #expect(request.content.body == "Before noon")
        #expect(request.content.userInfo["alarmId"] as? String == "a1")
        #expect(request.content.userInfo["taskId"] as? String == "t1")
    }

    @Test("lets a priority alarm through notification summaries")
    func priority() {
        #expect(
            AlarmNotifications.request(for: firing(isPriority: true)).content.interruptionLevel
                == .timeSensitive)
        #expect(AlarmNotifications.request(for: firing()).content.interruptionLevel == .active)
    }

    @Test("offers Snooze Until… only where there's a picker for it")
    func customSnooze() {
        func actions(_ customSnooze: Bool) -> [String] {
            AlarmNotifications.categories(customSnooze: customSnooze)
                .first { $0.identifier == AlarmNotifications.category }?
                .actions.map(\.identifier) ?? []
        }

        #expect(actions(true).contains(AlarmNotifications.customSnoozeAction))
        #expect(!actions(false).contains(AlarmNotifications.customSnoozeAction))
        #expect(actions(false).first == AlarmNotifications.doneAction)
    }
}
