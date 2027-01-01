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

            try store.moveCategory(id: "kitchen", toSiblingIndex: 0)

            #expect(try base.order(store) == ["inbox", "home", "kitchen", "garden", "work"])
        }

        @Test("moves a top-level category, taking its children with it")
        func topLevel() throws {
            let store = try base.seeded()

            try store.moveCategory(id: "work", toSiblingIndex: 0)

            #expect(try base.order(store) == ["inbox", "work", "home", "garden", "kitchen"])
        }

        @Test("counts only the siblings above the drop point")
        func siblingIndex() throws {
            let rows = Today.outline(try base.seeded().categories())

            // Dropping Work between Garden and Kitchen puts one top-level sibling, Home, above it.
            #expect(Today.siblingIndex(of: "work", droppedAt: 3, in: rows) == 1)
            #expect(Today.siblingIndex(of: "work", droppedAt: 1, in: rows) == 0)
            #expect(Today.siblingIndex(of: "kitchen", droppedAt: 2, in: rows) == 0)
        }
    }

    @Suite("Deleting")
    struct Deleting {
        let base = CategoriesTests()

        @Test("allows deleting an empty category")
        func empty() throws {
            #expect(try base.seeded().canDeleteCategory(id: "work"))
        }

        @Test("refuses the Inbox, a parent, and a category with open tasks")
        func refused() throws {
            let store = try base.seeded()
            try base.base.task(store, "t", category: "garden", position: "a0", doDate: nil)

            #expect(try !store.canDeleteCategory(id: "inbox"))
            #expect(try !store.canDeleteCategory(id: "home"))
            #expect(try !store.canDeleteCategory(id: "garden"))
        }
    }
}
