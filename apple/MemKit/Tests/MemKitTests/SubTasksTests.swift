import Foundation
import Testing

@testable import MemKit

@Suite("Sub-tasks")
struct SubTasksTests {
    let base = AgendaTests()

    // "plan" holds "book" and "pack"; "pack" sorts first by position, though "book" is more
    // urgent. "solo" has no sub-tasks.
    func seeded() throws -> MemStore {
        let store = try base.store()
        try base.task(store, "plan", position: "a0")
        try base.task(store, "solo", position: "a1")
        try base.task(store, "book", priority: 1, position: "a1", parentTaskId: "plan")
        try base.task(store, "pack", position: "a0", parentTaskId: "plan")
        return store
    }

    func draft(_ title: String, categoryId: String? = nil) -> TaskDraft {
        TaskDraft(
            title: title, categoryId: categoryId, priority: 2, doDate: nil, deadline: nil,
            matches: [])
    }

    @Suite("In a category's list")
    struct ListTests {
        let subject = SubTasksTests()

        @Test("nests open sub-tasks beneath their parent, in sibling order")
        func nests() throws {
            let rows = try subject.seeded().nestedOpenTasks(inCategory: "inbox")

            #expect(rows.map(\.id) == ["plan", "pack", "book", "solo"])
            #expect(rows.map(\.isNested) == [false, true, true, false])
        }

        @Test("counts a parent's done sub-tasks")
        func progress() throws {
            let store = try subject.seeded()
            try store.complete(taskId: "pack")

            let rows = try store.nestedOpenTasks(inCategory: "inbox")

            #expect(rows.first?.progress == SubTaskProgress(done: 1, total: 2))
            #expect(rows.last?.progress == nil)
            #expect(rows.map(\.id) == ["plan", "book", "solo"])
        }

        @Test("shows a sub-task on its own once its parent is done")
        func orphan() throws {
            let store = try subject.seeded()
            try store.complete(taskId: "plan", includingSubTasks: false)

            let rows = try store.nestedOpenTasks(inCategory: "inbox")

            #expect(rows.map(\.id) == ["book", "pack", "solo"])
            #expect(rows.allSatisfy { !$0.isNested })
        }
    }

    @Suite("In a list of dated tasks")
    struct DatedListTests {
        let subject = SubTasksTests()

        @Test("nests a parent's sub-tasks, though they aren't dated")
        func undated() throws {
            let store = try subject.seeded()
            let all = try store.tasks()
            let shown = all.filter { $0.id == "plan" }

            let rows = Today.nested(shown, all: all)

            #expect(rows.map(\.id) == ["plan", "pack", "book"])
        }

        @Test("shows a dated sub-task once, beneath its parent")
        func once() throws {
            let store = try subject.seeded()
            let all = try store.tasks()
            let shown = all.filter { ["plan", "book"].contains($0.id) }

            let rows = Today.nested(shown, all: all)

            #expect(rows.map(\.id) == ["plan", "pack", "book"])
        }

        @Test("shows a sub-task on its own when its parent isn't on screen")
        func alone() throws {
            let store = try subject.seeded()
            let all = try store.tasks()
            let shown = all.filter { $0.id == "book" }

            #expect(Today.nested(shown, all: all).map(\.isNested) == [false])
            #expect(Today.nested(shown, all: all, parents: ["plan"]).isEmpty)
        }
    }

    @Suite("Adding")
    struct AddTests {
        let subject = SubTasksTests()

        @Test("files a sub-task in its parent's category, whatever the text named")
        func category() throws {
            let store = try subject.seeded()
            try subject.base.task(store, "trip", categoryId: "travel")

            let id = try #require(
                try store.addSubTask(subject.draft("Buy adapter", categoryId: "inbox"), to: "trip"))

            let task = try #require(try store.task(id: id))
            #expect(task.parentTaskId == "trip")
            #expect(task.categoryId == "travel")
            #expect(task.priority == 2)
        }

        @Test("adds nothing without the parent")
        func missingParent() throws {
            let store = try subject.seeded()

            #expect(try store.addSubTask(subject.draft("Buy adapter"), to: "gone") == nil)
        }
    }

    @Suite("Completing")
    struct CompleteTests {
        let subject = SubTasksTests()

        @Test("completes the open sub-tasks too when asked")
        func withSubTasks() throws {
            let store = try subject.seeded()

            try store.complete(taskId: "plan", includingSubTasks: true)

            #expect(try store.subTasks(of: "plan").allSatisfy(\.isCompleted))
            #expect(try store.task(id: "plan")?.isCompleted == true)
        }

        @Test("leaves the sub-tasks open otherwise")
        func withoutSubTasks() throws {
            let store = try subject.seeded()

            try store.complete(taskId: "plan", includingSubTasks: false)

            #expect(try store.subTasks(of: "plan").allSatisfy { !$0.isCompleted })
        }
    }

    @Suite("Deleting")
    struct DeleteTests {
        let subject = SubTasksTests()

        @Test("deletes a task's sub-tasks with it")
        func cascades() throws {
            let store = try subject.seeded()

            try store.deleteTask(id: "plan")

            #expect(try store.tasks().map(\.id) == ["solo"])
        }
    }

    @Suite("Moving to a category")
    struct MoveTests {
        let subject = SubTasksTests()

        @Test("takes a parent's sub-tasks with it")
        func parent() throws {
            let store = try subject.seeded()

            try store.edit(taskId: "plan", .category("work"))

            let moved = try store.tasks().filter { $0.categoryId == "work" }.map(\.id)
            #expect(Set(moved) == ["plan", "book", "pack"])
        }

        @Test("takes a sub-task out from under its parent")
        func subTask() throws {
            let store = try subject.seeded()

            try store.edit(taskId: "book", .category("work"))

            let task = try #require(try store.task(id: "book"))
            #expect(task.parentTaskId == nil)
            #expect(task.categoryId == "work")
        }
    }

    @Suite("Duplicating")
    struct DuplicateTests {
        let subject = SubTasksTests()

        @Test("copies a parent with its sub-tasks")
        func parent() throws {
            let store = try subject.seeded()

            let copy = try #require(try store.duplicateTask(id: "plan", as: "copy"))

            #expect(try store.subTasks(of: copy).map(\.title).sorted() == ["book", "pack"])
        }

        @Test("keeps a sub-task's copy beneath the same parent")
        func subTask() throws {
            let store = try subject.seeded()

            try store.duplicateTask(id: "book", as: "copy")

            #expect(try store.task(id: "copy")?.parentTaskId == "plan")
        }
    }

    @Suite("Reordering")
    struct ReorderTests {
        let subject = SubTasksTests()

        @Test("orders a sub-task among its siblings, whatever their priority")
        func siblings() throws {
            let store = try subject.seeded()

            try store.moveTask(id: "book", to: TaskDrop(afterId: nil, beforeId: "pack"))

            #expect(try store.subTasks(of: "plan").map(\.id) == ["book", "pack"])
        }

        @Test("refuses a drop among another task's sub-tasks")
        func otherParent() throws {
            let store = try subject.seeded()
            let shown = try store.nestedOpenTasks(inCategory: "inbox").map(\.task)
            let solo = try #require(shown.last)

            // The gap between "pack" and "book".
            #expect(Today.taskDrop(of: solo, atGap: 2, in: shown.dropLast()) == nil)
        }
    }
}
