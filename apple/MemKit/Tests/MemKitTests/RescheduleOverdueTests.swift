import Foundation
import Testing

@testable import MemKit

@Suite("Rescheduling overdue tasks")
struct RescheduleOverdueTests {
    let base = TodayTests()
    let yesterday = TaskDate.floatingDate(date: "2026-12-30")
    let today = TaskDate.floatingDate(date: "2026-12-31")
    let tomorrow = TaskDate.floatingDate(date: "2027-01-01")

    /// A store with one task late against its do date, one due today, and `setUp` applied
    /// before rescheduling to tomorrow.
    func subject(_ setUp: (MemStore) throws -> Void = { _ in }) throws -> (MemStore, Int) {
        let store = try base.store()
        try base.category(store, "inbox", "Inbox", position: "a0", inbox: true)
        try base.task(store, "late", category: "inbox", position: "a0", doDate: yesterday)
        try base.task(store, "due", category: "inbox", position: "a1", doDate: today)
        try setUp(store)
        let moved = try store.rescheduleOverdue(
            to: tomorrow, now: base.now, timeZone: base.melbourne)
        return (store, moved)
    }

    @Test("moves a late task's do date")
    func movesOverdue() throws {
        let (store, _) = try subject()

        #expect(try store.task(id: "late")?.doDate == tomorrow)
    }

    @Test("leaves tasks due today alone")
    func leavesToday() throws {
        let (store, _) = try subject()

        #expect(try store.task(id: "due")?.doDate == today)
    }

    @Test("counts the tasks it moved")
    func counts() throws {
        let (_, moved) = try subject()

        #expect(moved == 1)
    }

    @Test("can be undone")
    func undoes() throws {
        let store = try base.store()
        try base.category(store, "inbox", "Inbox", position: "a0", inbox: true)
        try base.task(store, "late", category: "inbox", position: "a0", doDate: yesterday)
        let change = try store.undoable(holdUntil: base.now.addingTimeInterval(8)) {
            try store.rescheduleOverdue(to: tomorrow, now: base.now, timeZone: base.melbourne)
        }

        try store.undo(change)

        #expect(try store.task(id: "late")?.doDate == yesterday)
    }

    @Suite("When a task's deadline has passed")
    struct PastDeadline {
        let outer = RescheduleOverdueTests()

        @Test("leaves its dates alone")
        func leavesDates() throws {
            let (store, _) = try outer.subject { store in
                try outer.base.task(
                    store, "missed", category: "inbox", position: "a2", doDate: outer.yesterday)
                try store.edit(taskId: "missed", .deadline(outer.yesterday))
            }
            let task = try store.task(id: "missed")

            #expect(task?.doDate == outer.yesterday)
            #expect(task?.deadline == outer.yesterday)
        }
    }

    @Suite("When a task's deadline is today")
    struct DeadlineToday {
        let outer = RescheduleOverdueTests()

        @Test("leaves its late do date alone")
        func leavesDoDate() throws {
            let (store, moved) = try outer.subject { store in
                try outer.base.task(
                    store, "pressing", category: "inbox", position: "a2", doDate: outer.yesterday)
                try store.edit(taskId: "pressing", .deadline(outer.today))
            }

            #expect(try store.task(id: "pressing")?.doDate == outer.yesterday)
            #expect(moved == 1)
        }
    }
}

@Suite("Today's deadline section")
struct TodayDeadlineTests {
    let base = TodayTests()

    func entries(deadline: String) throws -> [TodayEntry] {
        let store = try base.store()
        try base.category(store, "inbox", "Inbox", position: "a0", inbox: true)
        try base.task(store, "task", category: "inbox", position: "a0", doDate: nil)
        try store.edit(taskId: "task", .deadline(.floatingDate(date: deadline)))
        return try store.today(now: base.now, timeZone: base.melbourne)
    }

    @Test("holds a task whose deadline is today")
    func today() throws {
        #expect(try entries(deadline: "2026-12-31").map(\.deadlineDue) == [true])
    }

    @Test("holds a task whose deadline has passed")
    func past() throws {
        #expect(try entries(deadline: "2026-12-29").map(\.deadlineDue) == [true])
    }

    @Test("doesn't hold a task only late against its do date")
    func doDateOnly() throws {
        let store = try base.store()
        try base.category(store, "inbox", "Inbox", position: "a0", inbox: true)
        try base.task(
            store, "task", category: "inbox", position: "a0",
            doDate: .floatingDate(date: "2026-12-29"))

        let entry = try store.today(now: base.now, timeZone: base.melbourne).first

        #expect(entry?.deadlineDue == false)
        #expect(entry?.overdue == true)
    }
}
