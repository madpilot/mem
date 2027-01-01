import Foundation
import Testing

@testable import MemKit

@Suite("Today")
struct TodayTests {
    let melbourne = TimeZone(identifier: "Australia/Melbourne")!
    // Thursday 31 December 2026, 10:00 in Melbourne.
    let now = Date(timeIntervalSince1970: 1_798_671_600)
    let clock = FakeClock()

    func store() throws -> MemStore {
        try MemStore.inMemory(clock: HybridClock(nodeId: "phone", now: clock.now))
    }

    func category(
        _ store: MemStore, _ id: String, _ name: String, parent: String? = nil, position: String,
        inbox: Bool = false
    )
        throws
    {
        try store.apply(serverRows: [
            SyncedRow(
                entity: .category,
                id: id,
                fields: [
                    "name": .string(name), "parentId": parent.map(JSONValue.string) ?? .null,
                    "position": .string(position), "isInbox": .bool(inbox), "deletedAt": .null,
                ],
                fieldClocks: [:],
                seq: "1"
            )
        ])
    }

    func task(
        _ store: MemStore, _ id: String, priority: Int = 3, category: String, position: String,
        doDate: TaskDate?
    )
        throws
    {
        try store.apply(serverRows: [
            SyncedRow(
                entity: .task,
                id: id,
                fields: [
                    "title": .string(id), "priority": .number(Double(priority)),
                    "categoryId": .string(category),
                    "position": .string(position),
                    "doDate": try doDate.map(JSONValue.init(encoding:)) ?? .null,
                    "deadline": .null, "completedAt": .null, "deletedAt": .null,
                ],
                fieldClocks: [:],
                seq: "2"
            )
        ])
    }

    @Test("orders by priority, then category tree order, then position")
    func ordering() throws {
        let store = try store()
        try category(store, "inbox", "Inbox", position: "a0", inbox: true)
        try category(store, "work", "Work", position: "a1")
        try category(store, "home", "Home", position: "a2")
        try category(store, "garden", "Garden", parent: "work", position: "a0")
        let today = TaskDate.floatingDate(date: "2026-12-31")
        try task(store, "home-1", category: "home", position: "a0", doDate: today)
        try task(store, "garden-1", category: "garden", position: "a0", doDate: today)
        try task(store, "work-2", category: "work", position: "a1", doDate: today)
        try task(store, "work-1", category: "work", position: "a0", doDate: today)
        try task(store, "urgent", priority: 1, category: "home", position: "a0", doDate: today)
        try task(store, "inbox-1", category: "inbox", position: "a0", doDate: today)

        let ids = try store.today(now: now, timeZone: melbourne).map(\.id)

        #expect(ids == ["urgent", "inbox-1", "work-1", "work-2", "garden-1", "home-1"])
    }

    @Test("outlines the category tree with each category's depth")
    func outline() throws {
        let store = try store()
        try category(store, "inbox", "Inbox", position: "a0", inbox: true)
        try category(store, "work", "Work", position: "a1")
        try category(store, "garden", "Garden", parent: "work", position: "a0")
        try category(store, "beds", "Beds", parent: "garden", position: "a0")
        try category(store, "home", "Home", position: "a2")

        let rows = Today.outline(try store.categories()).map { "\($0.id):\($0.depth)" }

        #expect(rows == ["inbox:0", "work:0", "garden:1", "beds:2", "home:0"])
    }

    @Test("lists a category's open tasks by priority, then position, unplaced ones last")
    func categoryTasks() throws {
        let store = try store()
        try category(store, "inbox", "Inbox", position: "a0", inbox: true)
        try category(store, "work", "Work", position: "a1")
        try task(store, "work-2", category: "work", position: "a1", doDate: nil)
        try task(store, "work-1", category: "work", position: "a0", doDate: nil)
        try task(store, "urgent", priority: 1, category: "work", position: "a2", doDate: nil)
        try task(store, "elsewhere", category: "inbox", position: "a0", doDate: nil)
        try store.complete(taskId: "work-2")
        let draft = TaskDraft(
            title: "new", categoryId: "work", priority: 3, doDate: nil, deadline: nil, matches: [])
        let added = try store.addTask(draft, id: "new")

        let ids = try store.openTasks(inCategory: "work").map(\.id)

        #expect(ids == ["urgent", "work-1", added])
    }

    @Test("includes overdue tasks, marked overdue, and leaves out future ones")
    func dates() throws {
        let store = try store()
        try category(store, "inbox", "Inbox", position: "a0", inbox: true)
        try task(
            store, "late", category: "inbox", position: "a0",
            doDate: .floatingDate(date: "2026-12-30"))
        try task(
            store, "now", category: "inbox", position: "a1",
            doDate: .floatingDateTime(date: "2026-12-31", time: "23:00"))
        try task(
            store, "tomorrow", category: "inbox", position: "a2",
            doDate: .floatingDate(date: "2027-01-01"))
        // 23:30 UTC on the 31st is already 1 January in Melbourne.
        try task(
            store, "instant", category: "inbox", position: "a3",
            doDate: .instant("2026-12-31T23:30:00.000Z"))

        let entries = try store.today(now: now, timeZone: melbourne)

        #expect(entries.map(\.id) == ["late", "now"])
        #expect(entries.map(\.overdue) == [true, false])
    }

    @Test("leaves out completed tasks")
    func completed() throws {
        let store = try store()
        try category(store, "inbox", "Inbox", position: "a0", inbox: true)
        try task(
            store, "done", category: "inbox", position: "a0",
            doDate: .floatingDate(date: "2026-12-31"))

        try store.complete(taskId: "done", at: now)

        #expect(try store.today(now: now, timeZone: melbourne).isEmpty)
    }
}

@Suite("Task actions")
struct TaskActionTests {
    let clock = FakeClock()

    @Test("files a new task in the Inbox when the parser found no category")
    func inbox() throws {
        let store = try MemStore.inMemory(clock: HybridClock(nodeId: "phone", now: clock.now))
        try store.apply(serverRows: [
            SyncedRow(
                entity: .category, id: "inbox",
                fields: ["name": .string("Inbox"), "isInbox": .bool(true)],
                fieldClocks: [:], seq: "1")
        ])
        let draft = try TaskParser().parse(
            "Buy milk !!2 tomorrow", now: clock.now(), timeZone: "Australia/Melbourne",
            categories: [])

        let id = try store.addTask(draft)

        let task = try #require(try store.tasks().first { $0.id == id })
        #expect(task.title == "Buy milk")
        #expect(task.priority == 2)
        #expect(task.categoryId == "inbox")
        #expect(
            try store.pendingOperations().first?.fields.keys.sorted() == [
                "categoryId", "deadline", "doDate", "priority", "title",
            ])
    }

    @Test("adds a description with the task, and leaves an empty one out")
    func notes() throws {
        let store = try MemStore.inMemory(clock: HybridClock(nodeId: "phone", now: clock.now))
        let draft = try TaskParser().parse(
            "Buy milk", now: clock.now(), timeZone: "Australia/Melbourne", categories: [])

        let described = try store.addTask(draft, notes: "Full cream")
        let bare = try store.addTask(draft, notes: "")

        let tasks = try store.tasks()
        #expect(tasks.first { $0.id == described }?.notes == "Full cream")
        #expect(tasks.first { $0.id == bare }?.notes == nil)
    }

    @Test("queues raw text with the needsParse flag where the parser can't run")
    func deferred() throws {
        let store = try MemStore.inMemory(clock: HybridClock(nodeId: "watch", now: clock.now))

        try store.addUnparsedTask(
            "Call Sam tomorrow", enteredAt: clock.now(),
            timeZone: TimeZone(identifier: "Australia/Melbourne")!)

        let operation = try #require(try store.pendingOperations().first)
        #expect(operation.fields["needsParse"] == .bool(true))
        #expect(operation.fields["inputTz"] == .string("Australia/Melbourne"))
        #expect(try store.tasks().first?.title == "Call Sam tomorrow")
    }

    @Test("files raw text in the list it was added from, until the server parses it")
    func deferredInList() throws {
        let store = try MemStore.inMemory(clock: HybridClock(nodeId: "watch", now: clock.now))
        let today = TaskDate.floatingDate(date: "2027-01-01")

        try store.addUnparsedTask(
            "Call Sam", enteredAt: clock.now(), timeZone: .current, categoryId: "work",
            doDate: today)

        let task = try #require(try store.tasks().first)
        #expect(task.categoryId == "work")
        #expect(task.doDate == today)
    }
}

@Suite("Today, spoken")
struct TodaySpokenTests {
    let australia = Locale(identifier: "en_AU")

    func entries(_ titles: String...) -> [TodayEntry] {
        titles.map { title in
            let row = SyncedRow(
                entity: .task, id: title, fields: ["title": .string(title)], fieldClocks: [:],
                seq: nil)
            return TodayEntry(task: TaskItem(row: row)!, overdue: false, deadlineDue: false)
        }
    }

    @Test("says when nothing is left")
    func none() {
        #expect(Today.spoken([]) == "Nothing's left for Today.")
    }

    @Test("names a single task")
    func one() {
        #expect(Today.spoken(entries("Call Sam")) == "One task for Today: Call Sam.")
    }

    @Test("names every task when there are only a few")
    func few() {
        #expect(
            Today.spoken(entries("A", "B", "C"), locale: australia)
                == "3 tasks for Today: A, B, and C.")
    }

    @Test("names the first few of a longer list")
    func many() {
        #expect(
            Today.spoken(entries("A", "B", "C", "D"), locale: australia)
                == "4 tasks for Today. The first 3 are A, B, and C.")
    }
}
