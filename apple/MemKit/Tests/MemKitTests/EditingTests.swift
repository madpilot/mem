import Foundation
import Testing

@testable import MemKit

@Suite("Editing")
struct EditingTests {
    @Suite("Task fields")
    struct FieldTests {
        let base = AgendaTests()

        @Test(
            "writes each edit to its own field",
            arguments: [
                (TaskEdit.title("Renamed"), "title", JSONValue.string("Renamed")),
                (TaskEdit.notes("Bring the ladder"), "notes", JSONValue.string("Bring the ladder")),
                (TaskEdit.notes(""), "notes", JSONValue.null),
                (TaskEdit.category("work"), "categoryId", JSONValue.string("work")),
                (TaskEdit.priority(1), "priority", JSONValue.number(1)),
                (TaskEdit.doDate(nil), "doDate", JSONValue.null),
                (TaskEdit.deadline(nil), "deadline", JSONValue.null),
            ])
        func fields(edit: TaskEdit, field: String, value: JSONValue) throws {
            let store = try base.store()
            try base.task(store, "task")

            try store.edit(taskId: "task", edit)

            let operation = try #require(try store.pendingOperations().first)
            #expect(operation.fields == [field: value])
        }

        @Test("sets a do date, then clears it")
        func doDate() throws {
            let store = try base.store()
            try base.task(store, "task")

            try store.edit(taskId: "task", .doDate(.floatingDate(date: "2027-01-01")))
            #expect(try store.task(id: "task")?.doDate == .floatingDate(date: "2027-01-01"))

            try store.edit(taskId: "task", .doDate(nil))
            #expect(try store.task(id: "task")?.doDate == nil)
        }
    }

    @Suite("Duplicating")
    struct DuplicateTests {
        let base = AgendaTests()

        @Test("copies a task's fields and alarms to a new open task")
        func copy() throws {
            let store = try base.store()
            try base.task(store, "task")
            try store.edit(taskId: "task", .notes("Bring the ladder"))
            try store.edit(taskId: "task", .priority(1))
            try store.edit(taskId: "task", .deadline(.floatingDate(date: "2027-01-05")))
            try store.addAlarm(
                taskId: "task", trigger: .relative(anchor: .deadline, offsetMinutes: -60),
                isPriority: true)
            try store.complete(taskId: "task")

            let id = try #require(try store.duplicateTask(id: "task"))

            let original = try #require(try store.task(id: "task"))
            let copy = try #require(try store.task(id: id))
            #expect(copy.title == original.title)
            #expect(copy.notes == "Bring the ladder")
            #expect(copy.priority == 1)
            #expect(copy.categoryId == original.categoryId)
            #expect(copy.doDate == original.doDate)
            #expect(copy.deadline == .floatingDate(date: "2027-01-05"))
            #expect(!copy.isCompleted)
            let alarm = try #require(try store.alarms(forTask: id).first)
            #expect(alarm.trigger == .relative(anchor: .deadline, offsetMinutes: -60))
            #expect(alarm.isPriority)
        }

        @Test("does nothing for a task that isn't there")
        func missing() throws {
            #expect(try base.store().duplicateTask(id: "nope") == nil)
        }
    }

    @Suite("Reordering")
    struct ReorderTests {
        let base = AgendaTests()

        // a, b and c are priority 3; urgent is priority 1 and sorts first.
        func seeded() throws -> MemStore {
            let store = try base.store()
            try base.task(store, "a", position: "a0")
            try base.task(store, "b", position: "a1")
            try base.task(store, "c", position: "a2")
            try base.task(store, "urgent", priority: 1, position: "a0")
            return store
        }

        func order(_ store: MemStore) throws -> [String] {
            try store.openTasks(inCategory: "inbox").map(\.id)
        }

        @Test("moves a task after the task above the drop point")
        func after() throws {
            let store = try seeded()

            try store.moveTask(id: "a", to: TaskDrop(afterId: "b", beforeId: "c"))

            #expect(try order(store) == ["urgent", "b", "a", "c"])
        }

        @Test("moves a task to the top of its priority")
        func top() throws {
            let store = try seeded()

            try store.moveTask(id: "c", to: TaskDrop(afterId: nil, beforeId: "a"))

            #expect(try order(store) == ["urgent", "c", "a", "b"])
        }

        @Test("lands only next to a task of its own priority")
        func gaps() throws {
            let tasks = try seeded().openTasks(inCategory: "inbox")
            let c = try #require(tasks.last)
            let shown = tasks.filter { $0.id != "c" }

            // Shown: urgent, a, b. Above urgent and between urgent and a aren't in c's group.
            #expect(Today.taskDrop(of: c, atGap: 0, in: shown) == nil)
            #expect(
                Today.taskDrop(of: c, atGap: 1, in: shown)
                    == TaskDrop(afterId: nil, beforeId: "a"))
            #expect(
                Today.taskDrop(of: c, atGap: 2, in: shown)
                    == TaskDrop(afterId: "a", beforeId: "b"))
            #expect(
                Today.taskDrop(of: c, atGap: 3, in: shown)
                    == TaskDrop(afterId: "b", beforeId: nil))
        }
    }

    @Suite("Alarms")
    struct AlarmEditTests {
        let base = AgendaTests()

        @Test("sends only a relative alarm's own trigger fields")
        func relative() throws {
            let store = try base.store()
            try base.task(store, "task")

            let id = try store.addAlarm(
                taskId: "task", trigger: .relative(anchor: .doDate, offsetMinutes: -30),
                isPriority: true)

            let operation = try #require(try store.pendingOperations().first)
            #expect(
                operation.fields == [
                    "taskId": .string("task"), "isPriority": .bool(true),
                    "kind": .string("relative"), "anchor": .string("do"),
                    "offsetMinutes": .number(-30),
                ])
            let alarm = try #require(try store.alarms(forTask: "task").first)
            #expect(alarm.id == id)
            #expect(alarm.trigger == .relative(anchor: .doDate, offsetMinutes: -30))
            #expect(alarm.isPriority)
        }

        @Test("adds an alarm at a set time")
        func absolute() throws {
            let store = try base.store()
            try base.task(store, "task")
            let at = TaskDate.floatingDateTime(date: "2027-01-02", time: "15:00")

            try store.addAlarm(taskId: "task", trigger: .at(at))

            #expect(try store.alarms(forTask: "task").map(\.trigger) == [.at(at)])
        }

        @Test("drops a deleted alarm from the task's list")
        func delete() throws {
            let store = try base.store()
            try base.task(store, "task")
            let id = try store.addAlarm(
                taskId: "task", trigger: .relative(anchor: .deadline, offsetMinutes: 0))

            try store.delete(.alarm, id: id)

            #expect(try store.alarms(forTask: "task").isEmpty)
        }
    }
}
