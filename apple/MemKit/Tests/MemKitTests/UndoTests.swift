import Foundation
import Testing

@testable import MemKit

@Suite("Undoing a delete")
struct UndoTests {
    let base = AgendaTests()
    let categories = CategoriesTests()
    let now = Date(timeIntervalSince1970: 1_798_671_600)
    var holdUntil: Date { now.addingTimeInterval(8) }
    var afterHold: Date { now.addingTimeInterval(9) }

    func titles(_ store: MemStore) throws -> [String] {
        try store.tasks().map(\.title).sorted()
    }

    func deleting(_ id: String, in store: MemStore) throws -> UndoableChange {
        try store.undoable(holdUntil: holdUntil) { try store.deleteTask(id: id) }
    }

    @Suite("Within the hold")
    struct Held {
        let subject = UndoTests()

        @Test("hides the task at once, but keeps the delete from the server")
        func held() throws {
            let store = try subject.base.store()
            try subject.base.task(store, "plan")

            _ = try subject.deleting("plan", in: store)

            #expect(try subject.titles(store).isEmpty)
            #expect(try store.pendingOperations(now: subject.now).isEmpty)
            #expect(try store.pendingOperations(now: subject.afterHold).count == 1)
        }

        @Test("brings the task and its sub-tasks back, and drops the queued deletes")
        func undo() throws {
            let store = try subject.base.store()
            try subject.base.task(store, "plan")
            try subject.base.task(store, "book", parentTaskId: "plan")
            let change = try subject.deleting("plan", in: store)

            #expect(try store.undo(change))

            #expect(try subject.titles(store) == ["book", "plan"])
            #expect(try store.pendingOperations(now: subject.afterHold).isEmpty)
        }

        @Test("keeps a change pulled from the server in the meantime")
        func pulled() throws {
            let store = try subject.base.store()
            try subject.base.task(store, "plan")
            let change = try subject.deleting("plan", in: store)
            try subject.base.task(store, "plan", title: "Plan the trip")

            try store.undo(change)

            #expect(try subject.titles(store) == ["Plan the trip"])
        }

        @Test("keeps writes queued before it")
        func earlier() throws {
            let store = try subject.base.store()
            try subject.base.task(store, "plan")
            try store.edit(taskId: "plan", .title("Plan the trip"))
            let change = try subject.deleting("plan", in: store)

            try store.undo(change)

            let queued = try store.pendingOperations(now: subject.afterHold)
            #expect(queued.map(\.fields) == [["title": .string("Plan the trip")]])
            #expect(try subject.titles(store) == ["Plan the trip"])
        }

        @Test("puts a deleted category's tasks and sub-categories back")
        func category() throws {
            let store = try subject.categories.seeded()
            try subject.base.task(store, "weed", categoryId: "garden")
            let change = try store.undoable(holdUntil: subject.holdUntil) {
                try store.deleteCategory(id: "home")
            }

            try store.undo(change)

            #expect(
                try subject.categories.order(store) == [
                    "inbox", "home", "garden", "kitchen", "work",
                ])
            #expect(try store.tasks().first?.categoryId == "garden")
        }
    }

    @Suite("Once pushed")
    struct Pushed {
        let subject = UndoTests()

        @Test("can't be undone, and leaves the task deleted")
        func pushed() throws {
            let store = try subject.base.store()
            try subject.base.task(store, "plan")
            let change = try subject.deleting("plan", in: store)
            let sent = try store.pendingOperations(now: subject.afterHold)
            try store.removeOperations(sent.map(\.outboxId))

            #expect(try !store.undo(change))
            #expect(try subject.titles(store).isEmpty)
        }
    }
}
