import Foundation
import Testing

@testable import MemKit

@Suite("Categories")
struct CategoriesTests {
    let base = TodayTests()

    func seeded() throws -> MemStore {
        let store = try base.store()
        try base.category(store, "inbox", "Inbox", position: "a0", inbox: true)
        try base.category(store, "home", "Home", position: "a1")
        try base.category(store, "work", "Work", position: "a2")
        try base.category(store, "garden", "Garden", parent: "home", position: "a0")
        try base.category(store, "kitchen", "Kitchen", parent: "home", position: "a1")
        return store
    }

    func order(_ store: MemStore) throws -> [String] {
        Today.outline(try store.categories()).map(\.id)
    }

    @Suite("Order keys")
    struct Keys {
        // Each expected key is what the server's fractional-indexing package returns.
        @Test(
            "matches the server's keys",
            arguments: [
                (nil, nil, "a0"), (nil, "a0", "Zz"), ("a0", nil, "a1"), ("a0", "a1", "a0V"),
                ("a0", "a0V", "a0G"), ("Zz", "a0", "ZzV"), ("a0V", "a1", "a0l"),
                ("az", nil, "b00"), ("a0", "a01", "a00V"), ("b00", "b01", "b00V"),
                ("zzzzzzzzzzzzzzzzzzzzzzzzzzz", nil, "zzzzzzzzzzzzzzzzzzzzzzzzzzzV"),
            ] as [(String?, String?, String)])
        func between(a: String?, b: String?, expected: String) throws {
            #expect(try FractionalIndex.between(a, b) == expected)
        }

        @Test("refuses keys out of order")
        func outOfOrder() {
            #expect(throws: FractionalIndex.InvalidKey.self) {
                try FractionalIndex.between("a1", "a0")
            }
        }
    }

    @Suite("Adding and editing")
    struct Editing {
        let base = CategoriesTests()

        @Test("adds a category under a parent, at the end of its siblings")
        func add() throws {
            let store = try base.seeded()

            let id = try store.addCategory(name: "Shed", parentId: "home")

            #expect(try base.order(store) == ["inbox", "home", "garden", "kitchen", id, "work"])
        }

        @Test("renames a category without moving it")
        func rename() throws {
            let store = try base.seeded()

            try store.editCategory(id: "garden", name: "Yard", parentId: "home")

            let garden = try #require(try store.categories().first { $0.id == "garden" })
            #expect(garden.name == "Yard")
            #expect(garden.position == "a0")
        }

        @Test("moves a category to the end of its new parent's children")
        func reparent() throws {
            let store = try base.seeded()

            try store.editCategory(id: "garden", name: "Garden", parentId: nil)

            #expect(try base.order(store) == ["inbox", "home", "kitchen", "work", "garden"])
        }

        @Test("finds a name already taken, ignoring case")
        func taken() throws {
            let store = try base.seeded()

            #expect(try store.categoryNameTaken("GARDEN", except: nil))
            #expect(try !store.categoryNameTaken("Garden", except: "garden"))
            #expect(try !store.categoryNameTaken("Shed", except: nil))
        }
    }

    @Suite("Reordering")
    struct Reordering {
        let base = CategoriesTests()

        @Test("moves a category before its first sibling")
        func first() throws {
            let store = try base.seeded()

            try store.moveCategory(id: "kitchen", into: "home", after: nil)

            #expect(try base.order(store) == ["inbox", "home", "kitchen", "garden", "work"])
        }

        @Test("moves a top-level category, taking its children with it")
        func topLevel() throws {
            let store = try base.seeded()

            try store.moveCategory(id: "home", into: nil, after: "work")

            #expect(try base.order(store) == ["inbox", "work", "home", "garden", "kitchen"])
        }

        @Test("moves a category under a new parent, after the sibling asked for")
        func reparent() throws {
            let store = try base.seeded()

            try store.moveCategory(id: "work", into: "home", after: "garden")

            #expect(try base.order(store) == ["inbox", "home", "garden", "work", "kitchen"])
            #expect(try store.categories().first { $0.id == "work" }?.parentId == "home")
        }
    }

    @Suite("Dropping")
    struct Dropping {
        let base = CategoriesTests()

        // Home, Garden and Kitchen, with Work dragged out of the way.
        func rows() throws -> [OutlineRow] {
            let shown = Today.outline(try base.seeded().categories()).filter {
                !$0.category.isInbox
            }
            return Today.removingSubtree(of: "work", from: shown)
        }

        @Test("takes a category and everything beneath it out of the outline")
        func subtree() throws {
            let shown = Today.outline(try base.seeded().categories())

            #expect(Today.removingSubtree(of: "home", from: shown).map(\.id) == ["inbox", "work"])
        }

        @Test("allows from the depth of the row below to one deeper than the row above")
        func depths() throws {
            let rows = try rows()

            #expect(Today.dropDepths(at: 0, in: rows) == 0...0)
            #expect(Today.dropDepths(at: 1, in: rows) == 1...1)
            #expect(Today.dropDepths(at: 2, in: rows) == 1...2)
            #expect(Today.dropDepths(at: 3, in: rows) == 0...2)
        }

        @Test(
            "lands after the nearest row at the same depth",
            arguments: [
                (3, 0, CategoryDrop(parentId: nil, afterId: "home")),
                (3, 1, CategoryDrop(parentId: "home", afterId: "kitchen")),
                (3, 2, CategoryDrop(parentId: "kitchen", afterId: nil)),
                (1, 1, CategoryDrop(parentId: "home", afterId: nil)),
                (0, 0, CategoryDrop(parentId: nil, afterId: nil)),
            ])
        func drop(gap: Int, depth: Int, expected: CategoryDrop) throws {
            #expect(Today.drop(at: gap, depth: depth, in: try rows()) == expected)
        }
    }

    @Suite("Deleting")
    struct Deleting {
        let base = CategoriesTests()
        let agenda = AgendaTests()

        func categoryOf(_ store: MemStore, _ taskId: String) throws -> String? {
            try store.tasks().first { $0.id == taskId }?.categoryId
        }

        @Suite("A parent")
        struct Parent {
            let subject = Deleting()

            @Test("moves its children up to the top level, after their new siblings, in order")
            func children() throws {
                let store = try subject.base.seeded()

                try store.deleteCategory(id: "home")

                #expect(try subject.base.order(store) == ["inbox", "work", "garden", "kitchen"])
            }

            @Test("moves its tasks, open and completed, to the Inbox")
            func tasks() throws {
                let store = try subject.base.seeded()
                try subject.agenda.task(store, "open", categoryId: "home")
                try subject.agenda.task(store, "done", categoryId: "home", completed: true)

                try store.deleteCategory(id: "home")

                #expect(try subject.categoryOf(store, "open") == "inbox")
                #expect(try subject.categoryOf(store, "done") == "inbox")
            }

            @Test("describes what it moves")
            func impact() throws {
                let store = try subject.base.seeded()
                try subject.agenda.task(store, "open", categoryId: "home")

                let impact = try store.deletionImpact(of: "home")

                #expect(impact?.taskCount == 1)
                #expect(impact?.childCount == 2)
                #expect(impact?.taskTarget.id == "inbox")
            }
        }

        @Suite("A child")
        struct Child {
            let subject = Deleting()

            @Test("moves its tasks to its parent")
            func tasks() throws {
                let store = try subject.base.seeded()
                try subject.agenda.task(store, "weed", categoryId: "garden")

                try store.deleteCategory(id: "garden")

                #expect(try subject.categoryOf(store, "weed") == "home")
                #expect(try store.deletionImpact(of: "kitchen")?.taskTarget.id == "home")
            }
        }

        @Test("leaves the Inbox alone")
        func inbox() throws {
            let store = try base.seeded()

            try store.deleteCategory(id: "inbox")

            #expect(try store.categories().contains { $0.id == "inbox" })
            #expect(try store.deletionImpact(of: "inbox") == nil)
        }
    }
}
