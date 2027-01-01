import Foundation
import Testing

@testable import MemKit

@Suite("Agenda")
struct AgendaTests {
    let melbourne = TimeZone(identifier: "Australia/Melbourne")!
    // Thursday 31 December 2026, 10:00 in Melbourne.
    let now = Date(timeIntervalSince1970: 1_798_671_600)
    let clock = FakeClock()

    func store() throws -> MemStore {
        let store = try MemStore.inMemory(clock: HybridClock(nodeId: "phone", now: clock.now))
        try store.apply(serverRows: [
            SyncedRow(
                entity: .category, id: "inbox",
                fields: [
                    "name": .string("Inbox"), "position": .string("a0"), "isInbox": .bool(true),
                ],
                fieldClocks: [:], seq: "1")
        ])
        return store
    }

    func task(
        _ store: MemStore, _ id: String, title: String? = nil, notes: String? = nil,
        priority: Int = 3, position: String = "a0", doDate: TaskDate? = nil,
        deadline: TaskDate? = nil, categoryId: String = "inbox", parentTaskId: String? = nil,
        completed: Bool = false
    ) throws {
        try store.apply(serverRows: [
            SyncedRow(
                entity: .task,
                id: id,
                fields: [
                    "title": .string(title ?? id), "notes": notes.map(JSONValue.string) ?? .null,
                    "priority": .number(Double(priority)), "categoryId": .string(categoryId),
                    "parentTaskId": parentTaskId.map(JSONValue.string) ?? .null,
                    "position": .string(position),
                    "doDate": try doDate.map(JSONValue.init(encoding:)) ?? .null,
                    "deadline": try deadline.map(JSONValue.init(encoding:)) ?? .null,
                    "completedAt": completed ? .string("2026-12-30T00:00:00.000Z") : .null,
                    "deletedAt": .null,
                ],
                fieldClocks: [:],
                seq: "2"
            )
        ])
    }

    @Suite("Upcoming")
    struct UpcomingTests {
        let base = AgendaTests()

        @Test("groups open tasks by day from today, in priority order within a day")
        func groups() throws {
            let store = try base.store()
            try base.task(store, "late", doDate: .floatingDate(date: "2026-12-30"))
            try base.task(store, "today", doDate: .floatingDate(date: "2026-12-31"))
            try base.task(store, "later", position: "a1", doDate: .floatingDate(date: "2027-01-04"))
            try base.task(
                store, "urgent", priority: 1, position: "a2",
                doDate: .floatingDateTime(date: "2027-01-04", time: "09:00"))
            try base.task(store, "due", deadline: .floatingDate(date: "2027-01-02"))
            try base.task(store, "someday")
            try base.task(store, "done", doDate: .floatingDate(date: "2027-01-02"))
            try store.complete(taskId: "done")

            let days = try store.upcoming(now: base.now, timeZone: base.melbourne)

            #expect(days.map(\.date) == ["2026-12-31", "2027-01-02", "2027-01-04"])
            #expect(days.map { $0.tasks.map(\.id) } == [["today"], ["due"], ["urgent", "later"]])
        }

        @Test("fills the days between tasks, through at least the days asked for")
        func everyDay() {
            let report = UpcomingDay(date: "2027-01-02", tasks: [])
            let days = Upcoming.everyDay([report], from: "2026-12-31", count: 4)

            #expect(days.map(\.date) == ["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"])
        }

        @Test("runs past the days asked for to reach the last task")
        func reachesLast() {
            let later = UpcomingDay(date: "2027-03-01", tasks: [])
            let days = Upcoming.everyDay([later], from: "2027-02-27", count: 1)

            #expect(days.map(\.date) == ["2027-02-27", "2027-02-28", "2027-03-01"])
        }

        @Test("places a task by its do date ahead of its deadline")
        func doDateFirst() throws {
            let store = try base.store()
            try base.task(
                store, "task", doDate: .floatingDate(date: "2027-01-01"),
                deadline: .floatingDate(date: "2027-01-08"))

            let days = try store.upcoming(now: base.now, timeZone: base.melbourne)

            #expect(days.map(\.date) == ["2027-01-01"])
        }

        @Test("reads an instant on the local calendar")
        func instant() throws {
            let store = try base.store()
            // 23:30 UTC on the 31st is already 1 January in Melbourne.
            try base.task(store, "task", doDate: .instant("2026-12-31T23:30:00.000Z"))

            let days = try store.upcoming(now: base.now, timeZone: base.melbourne)

            #expect(days.map(\.date) == ["2027-01-01"])
        }
    }

    @Suite("Quick dates")
    struct QuickDateTests {
        let base = AgendaTests()

        @Test(
            "counts from the local day",
            arguments: [
                (QuickDate.today, "2026-12-31"),
                (QuickDate.tomorrow, "2027-01-01"),
                (QuickDate.nextWeek, "2027-01-04"),
                (QuickDate.nextMonth, "2027-01-31"),
            ])
        func days(quick: QuickDate, expected: String) {
            #expect(quick.day(now: base.now, timeZone: base.melbourne) == expected)
        }

        @Test("skips to the Monday after when today is a Monday")
        func monday() {
            // Monday 4 January 2027, 10:00 in Melbourne.
            let monday = base.now.addingTimeInterval(4 * 24 * 60 * 60)

            #expect(QuickDate.nextWeek.day(now: monday, timeZone: base.melbourne) == "2027-01-11")
        }

        @Test("lands on the last day of a shorter month")
        func shortMonth() {
            // 31 January 2027, 10:00 in Melbourne.
            let endOfJanuary = base.now.addingTimeInterval(31 * 24 * 60 * 60)

            #expect(
                QuickDate.nextMonth.day(now: endOfJanuary, timeZone: base.melbourne)
                    == "2027-02-28")
        }
    }

    @Suite("Search")
    struct SearchTests {
        let base = AgendaTests()

        @Test("matches open tasks by title or notes, ignoring case and accents")
        func matches() throws {
            let store = try base.store()
            try base.task(store, "title", title: "Book the café")
            try base.task(store, "notes", title: "Lunch", notes: "Try the new CAFE on Smith St")
            try base.task(store, "other", title: "Call Sam")
            try base.task(store, "done", title: "Cafe receipts")
            try store.complete(taskId: "done")

            let ids = try store.search("cafe").map(\.id)

            #expect(Set(ids) == ["title", "notes"])
        }

        @Test("finds nothing for a blank query")
        func blank() throws {
            let store = try base.store()
            try base.task(store, "task")

            #expect(try store.search("  ").isEmpty)
        }
    }

    @Suite("Counts")
    struct WriteTests {
        let base = AgendaTests()

        @Test("counts open tasks per category")
        func counts() throws {
            let store = try base.store()
            try base.task(store, "one")
            try base.task(store, "two")
            try base.task(store, "done")
            try store.complete(taskId: "done")

            #expect(try store.openTaskCounts() == ["inbox": 2])
        }

        @Test("lists the tasks that have alarms")
        func alarmed() throws {
            let store = try base.store()
            try base.task(store, "alarmed")
            try base.task(store, "quiet")
            try store.apply(serverRows: [
                SyncedRow(
                    entity: .alarm, id: "alarm",
                    fields: [
                        "taskId": .string("alarmed"), "kind": .string("absolute"),
                        "at": try JSONValue(encoding: TaskDate.instant("2027-01-01T00:00:00.000Z")),
                    ],
                    fieldClocks: [:], seq: "3")
            ])

            #expect(try store.alarmedTaskIds() == ["alarmed"])
        }
    }
}
