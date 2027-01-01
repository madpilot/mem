import Foundation
import Testing

@testable import MemKit

@Suite("Rescheduling overdue tasks")
struct RescheduleOverdueTests {
    let base = TodayTests()
    let yesterday = TaskDate.floatingDate(date: "2026-12-30")
    let today = TaskDate.floatingDate(date: "2026-12-31")
    let tomorrow = TaskDate.floatingDate(date: "2027-01-01")

    func subject() throws -> MemStore {
        let store = try base.store()
        try base.category(store, "inbox", "Inbox", position: "a0", inbox: true)
        try base.task(store, "late", category: "inbox", position: "a0", doDate: yesterday)
        try base.task(store, "due", category: "inbox", position: "a1", doDate: today)
        try store.rescheduleOverdue(to: tomorrow, now: base.now, timeZone: base.melbourne)
        return store
    }

    @Test("moves an overdue task's do date")
    func movesOverdue() throws {
        let store = try subject()

        #expect(try store.task(id: "late")?.doDate == tomorrow)
    }

    @Test("leaves tasks due today alone")
    func leavesToday() throws {
        let store = try subject()

        #expect(try store.task(id: "due")?.doDate == today)
    }

    @Suite("When a task is overdue by its deadline")
    struct PastDeadline {
        let base = RescheduleOverdueTests()

        func subject() throws -> MemStore {
            let store = try base.base.store()
            try base.base.category(store, "inbox", "Inbox", position: "a0", inbox: true)
            try base.base.task(store, "missed", category: "inbox", position: "a0", doDate: nil)
            try store.edit(taskId: "missed", .deadline(base.yesterday))
            try store.rescheduleOverdue(
                to: base.tomorrow, now: base.base.now, timeZone: base.base.melbourne)
            return store
        }

        @Test("gives it the new do date and keeps its deadline")
        func keepsDeadline() throws {
            let task = try subject().task(id: "missed")

            #expect(task?.doDate == base.tomorrow)
            #expect(task?.deadline == base.yesterday)
        }
    }
}
