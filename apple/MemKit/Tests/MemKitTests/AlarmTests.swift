import Foundation
import Testing

@testable import MemKit

@Suite("Alarm schedule")
struct AlarmScheduleTests {
    let melbourne = TimeZone(identifier: "Australia/Melbourne")!
    // Thursday 31 December 2026, 10:00 in Melbourne (UTC+11).
    let now = Date(timeIntervalSince1970: 1_798_671_600)
    let store: MemStore

    init() throws {
        store = try MemStore.inMemory(clock: HybridClock(nodeId: "phone"))
    }

    func task(
        _ id: String, doDate: TaskDate? = nil, deadline: TaskDate? = nil, completed: Bool = false
    ) throws {
        try store.apply(serverRows: [
            SyncedRow(
                entity: .task, id: id,
                fields: [
                    "title": .string(id), "priority": .number(3),
                    "doDate": try doDate.map(JSONValue.init(encoding:)) ?? .null,
                    "deadline": try deadline.map(JSONValue.init(encoding:)) ?? .null,
                    "completedAt": completed ? .string("2026-12-30T00:00:00Z") : .null,
                    "deletedAt": .null,
                ], fieldClocks: [:], seq: "1")
        ])
    }

    func alarm(
        _ id: String, task: String, _ fields: [String: JSONValue], snoozedUntil: String? = nil,
        priority: Bool = false
    ) throws {
        var all = fields
        all["taskId"] = .string(task)
        all["isPriority"] = .bool(priority)
        all["snoozedUntil"] = snoozedUntil.map(JSONValue.string) ?? .null
        all["deletedAt"] = .null
        try store.apply(serverRows: [
            SyncedRow(entity: .alarm, id: id, fields: all, fieldClocks: [:], seq: "2")
        ])
    }

    func at(_ date: String, _ time: String) throws -> [String: JSONValue] {
        [
            "kind": .string("absolute"),
            "at": try JSONValue(encoding: TaskDate.floatingDateTime(date: date, time: time)),
        ]
    }

    func relative(_ anchor: String, _ minutes: Int) -> [String: JSONValue] {
        [
            "kind": .string("relative"), "anchor": .string(anchor),
            "offsetMinutes": .number(Double(minutes)),
        ]
    }

    func upcoming() throws -> [String] {
        try store.upcomingAlarms(now: now, timeZone: melbourne).map {
            "\($0.alarmId) \($0.fireDate.formatted(.iso8601))"
        }
    }

    @Test("fires an absolute alarm at its wall-clock time where the phone is")
    func absolute() throws {
        try task("t1")
        try alarm("a1", task: "t1", try at("2026-12-31", "15:00"))

        #expect(try upcoming() == ["a1 2026-12-31T04:00:00Z"])
    }

    @Test("offsets a relative alarm from the anchor, at 09:00 when the anchor has no time")
    func relativeAlarm() throws {
        try task(
            "t1", doDate: .floatingDateTime(date: "2026-12-31", time: "18:30"),
            deadline: .floatingDate(date: "2027-01-02"))
        try alarm("before-do", task: "t1", relative("do", -15))
        try alarm("before-deadline", task: "t1", relative("deadline", -60))

        #expect(
            try upcoming() == [
                "before-do 2026-12-31T07:15:00Z", "before-deadline 2027-01-01T21:00:00Z",
            ])
    }

    @Test("leaves out alarms that have fired, have no anchor, need a place or belong to done tasks")
    func leftOut() throws {
        try task("t1")
        try task("done", completed: true)
        try alarm("past", task: "t1", try at("2026-12-31", "09:00"))
        try alarm("no-anchor", task: "t1", relative("deadline", 0))
        try alarm(
            "place", task: "t1",
            ["kind": .string("location"), "placeId": .string("p1"), "trigger": .string("arrive")])
        try alarm("finished", task: "done", try at("2027-01-01", "09:00"))
        try alarm("missing-task", task: "nope", try at("2027-01-01", "09:00"))

        #expect(try upcoming().isEmpty)
    }

    @Test("fires a snoozed alarm at the snooze, even one whose time has passed")
    func snoozed() throws {
        try task("t1")
        try alarm(
            "a1", task: "t1", try at("2026-12-31", "09:00"), snoozedUntil: "2026-12-31T00:15:00Z")

        #expect(try upcoming() == ["a1 2026-12-31T00:15:00Z"])
    }

    @Test("ignores a snooze left over from before the alarm's time")
    func staleSnooze() throws {
        try task("t1")
        try alarm(
            "a1", task: "t1", try at("2026-12-31", "15:00"), snoozedUntil: "2026-12-30T00:00:00Z")

        #expect(try upcoming() == ["a1 2026-12-31T04:00:00Z"])
    }

    @Test("keeps the soonest alarms up to the limit iOS allows")
    func limit() throws {
        try task("t1")
        for hour in (11...20).reversed() {
            try alarm("a\(hour)", task: "t1", try at("2026-12-31", "\(hour):00"))
        }

        let scheduled = AlarmSchedule.upcoming(
            alarms: try store.alarms(), tasks: try store.tasks(), now: now, timeZone: melbourne,
            limit: 3)

        #expect(scheduled.map(\.alarmId) == ["a11", "a12", "a13"])
    }

    @Test("snoozing writes the new time, queues it to sync, and reschedules")
    func snooze() throws {
        try task("t1")
        try alarm("a1", task: "t1", try at("2026-12-31", "10:30"))
        let until = SnoozeOption.oneHour.until(now: now, timeZone: melbourne)

        try store.snooze(alarmId: "a1", until: until)

        #expect(try upcoming() == ["a1 2026-12-31T00:00:00Z"])
        let operation = try #require(try store.pendingOperations().first)
        #expect(operation.entity == .alarm)
        #expect(operation.fields.keys.sorted() == ["snoozedUntil"])
    }

    @Test("turns a done task's alarms back on when it's reopened")
    func reopened() throws {
        try task("t1")
        try alarm("a1", task: "t1", try at("2027-01-01", "09:00"))

        try store.complete(taskId: "t1")
        #expect(try upcoming().isEmpty)

        try store.reopen(taskId: "t1")
        #expect(try upcoming() == ["a1 2026-12-31T22:00:00Z"])
    }

    @Test("turns a relative alarm back on when its anchor is set again")
    func anchorReturns() throws {
        let deadline = TaskDate.floatingDateTime(date: "2027-01-02", time: "10:00")
        try task("t1", deadline: deadline)
        try alarm("a1", task: "t1", relative("deadline", -60))

        try store.edit(taskId: "t1", .deadline(nil))
        #expect(try upcoming().isEmpty)

        try store.edit(taskId: "t1", .deadline(deadline))
        #expect(try upcoming() == ["a1 2027-01-01T22:00:00Z"])
    }

    @Suite("Snoozing a task")
    struct SnoozingTask {
        let subject: AlarmScheduleTests

        init() throws {
            subject = try AlarmScheduleTests()
        }

        func snooze() throws -> Bool {
            try subject.store.snooze(
                taskId: "t1", until: subject.now.addingTimeInterval(3600), now: subject.now,
                timeZone: subject.melbourne)
        }

        func snoozed() throws -> [String] {
            try subject.store.alarms().filter { $0.snoozedUntil != nil }.map(\.id)
        }

        @Test("snoozes the alarm that just went off")
        func justFired() throws {
            try subject.task("t1")
            try subject.alarm("a-earlier", task: "t1", try subject.at("2026-12-31", "08:00"))
            try subject.alarm("a-fired", task: "t1", try subject.at("2026-12-31", "09:55"))
            try subject.alarm("a-next", task: "t1", try subject.at("2026-12-31", "15:00"))

            #expect(try snooze())
            #expect(try snoozed() == ["a-fired"])
        }

        @Test("snoozes the next alarm when none went off recently")
        func next() throws {
            try subject.task("t1")
            try subject.alarm("a-old", task: "t1", try subject.at("2026-12-30", "09:00"))
            try subject.alarm("a-next", task: "t1", try subject.at("2026-12-31", "15:00"))

            #expect(try snooze())
            #expect(try snoozed() == ["a-next"])
        }

        @Test("says so when the task has no time-based alarm")
        func none() throws {
            try subject.task("t1")

            #expect(try !snooze())
        }
    }

    @Suite("State")
    struct State {
        let subject: AlarmScheduleTests

        init() throws {
            subject = try AlarmScheduleTests()
        }

        func state() throws -> AlarmSchedule.State {
            let alarm = try #require(try subject.store.alarms().first)
            let task = try #require(try subject.store.tasks().first)
            return AlarmSchedule.state(of: alarm, for: task)
        }

        @Test("is active on an open task")
        func active() throws {
            try subject.task("t1")
            try subject.alarm("a1", task: "t1", try subject.at("2027-01-01", "09:00"))

            #expect(try state() == .active)
        }

        @Test("is off on a done task")
        func done() throws {
            try subject.task("t1", completed: true)
            try subject.alarm("a1", task: "t1", try subject.at("2027-01-01", "09:00"))

            #expect(try state() == .taskCompleted)
        }

        @Test("is off when its anchor isn't set, naming the anchor")
        func anchorMissing() throws {
            try subject.task("t1")
            try subject.alarm("a1", task: "t1", subject.relative("do", 0))

            #expect(try state() == .anchorMissing(.doDate))
        }
    }
}

@Suite("Snooze options")
struct SnoozeOptionTests {
    let melbourne = TimeZone(identifier: "Australia/Melbourne")!

    @Test("snoozes until 09:00 tomorrow where the phone is, even late at night")
    func tomorrowMorning() {
        // 23:30 on 31 December in Melbourne.
        let lateNight = Date(timeIntervalSince1970: 1_798_720_200)

        let until = SnoozeOption.tomorrowMorning.until(now: lateNight, timeZone: melbourne)

        #expect(until.formatted(.iso8601) == "2026-12-31T22:00:00Z")
    }

    @Test("adds a fixed interval for the short options")
    func intervals() {
        let now = Date(timeIntervalSince1970: 0)

        #expect(
            [SnoozeOption.fiveMinutes, .fifteenMinutes, .oneHour].map {
                $0.until(now: now, timeZone: melbourne).timeIntervalSince1970
            } == [300, 900, 3600])
    }
}

@Suite("AlarmKit")
struct AlarmKitTests {
    let task = TaskItem(
        row: SyncedRow(
            entity: .task, id: "t1", fields: ["title": .string("Pay rent")], fieldClocks: [:],
            seq: nil))!

    func firing(_ alarmId: String, at seconds: TimeInterval) -> ScheduledAlarm {
        ScheduledAlarm(
            alarmId: alarmId, task: task, fireDate: Date(timeIntervalSince1970: seconds),
            isPriority: true)
    }

    @Test("gives a firing the same ID every time, and a rescheduled one a new ID")
    func ids() {
        #expect(firing("a1", at: 100).alarmKitId == firing("a1", at: 100).alarmKitId)
        #expect(firing("a1", at: 100).alarmKitId != firing("a1", at: 200).alarmKitId)
        #expect(firing("a1", at: 100).alarmKitId != firing("a2", at: 100).alarmKitId)
    }

    @Test("cancels what's no longer wanted and adds only what's missing")
    func plan() {
        let kept = firing("a1", at: 100)
        let moved = firing("a2", at: 200)
        let before = firing("a2", at: 150)

        let plan = AlarmKitPlan(
            scheduled: [kept.alarmKitId, before.alarmKitId], wanted: [kept, moved])

        #expect(plan.cancel == [before.alarmKitId])
        #expect(plan.add == [moved])
    }
}
