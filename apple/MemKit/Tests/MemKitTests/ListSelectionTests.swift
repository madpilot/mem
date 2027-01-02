import Testing

@testable import MemKit

@Suite("Picking tasks in a list")
struct ListSelectionTests {
    let order = ["a", "b", "c", "d", "e"]

    @Suite("With nothing picked")
    struct Empty {
        let order = ListSelectionTests().order
        var selection = ListSelection()

        @Test("picks the clicked task")
        mutating func plain() {
            selection.click("c", .plain, in: order)

            #expect(selection.ids == ["c"])
            #expect(selection.single == "c")
        }

        @Test("picks only the clicked task on a Shift-click")
        mutating func extend() {
            selection.click("c", .extend, in: order)

            #expect(selection.ids == ["c"])
            #expect(selection.anchor == "c")
        }

        @Test("starts at the top when moving down")
        mutating func down() {
            selection.step(1, in: order)

            #expect(selection.ids == ["a"])
        }

        @Test("starts at the bottom when moving up")
        mutating func up() {
            selection.step(-1, in: order)

            #expect(selection.ids == ["e"])
        }

        @Test("stays empty in an empty list")
        mutating func emptyList() {
            selection.step(1, in: [])

            #expect(selection.ids.isEmpty)
        }
    }

    @Suite("With one task picked")
    struct One {
        let order = ListSelectionTests().order
        var selection = ListSelection(ids: ["b"], anchor: "b")

        @Test("swaps it for a plainly clicked task")
        mutating func plain() {
            selection.click("d", .plain, in: order)

            #expect(selection.ids == ["d"])
        }

        @Test("adds a Command-clicked task")
        mutating func toggle() {
            selection.click("d", .toggle, in: order)

            #expect(selection.ids == ["b", "d"])
            #expect(selection.single == nil)
        }

        @Test("removes itself when Command-clicked again")
        mutating func untoggle() {
            selection.click("b", .toggle, in: order)

            #expect(selection.ids.isEmpty)
        }

        @Test("picks the range to a Shift-clicked task, either way")
        mutating func extend() {
            selection.click("d", .extend, in: order)
            #expect(selection.ids == ["b", "c", "d"])

            var upwards = ListSelection(ids: ["d"], anchor: "d")
            upwards.click("a", .extend, in: order)
            #expect(upwards.ids == ["a", "b", "c", "d"])
        }

        @Test("keeps its anchor across Shift-clicks")
        mutating func anchor() {
            selection.click("d", .extend, in: order)

            #expect(selection.anchor == "b")
        }

        @Test("moves to the next and previous task")
        mutating func step() {
            selection.step(1, in: order)
            #expect(selection.ids == ["c"])

            selection.step(-1, in: order)
            #expect(selection.ids == ["b"])
        }

        @Test("stops at either end")
        mutating func ends() {
            selection.step(-5, in: order)
            #expect(selection.ids == ["a"])

            selection.step(9, in: order)
            #expect(selection.ids == ["e"])
        }

        @Test("moves from the top when its task has left the list")
        mutating func gone() {
            selection.step(1, in: ["c", "d"])

            #expect(selection.ids == ["c"])
        }
    }

    @Suite("With several tasks picked")
    struct Several {
        let order = ListSelectionTests().order
        var selection = ListSelection(ids: ["a", "c"], anchor: "c")

        @Test("keeps the others when Shift-clicking a range")
        mutating func extend() {
            selection.click("e", .extend, in: order)

            #expect(selection.ids == ["a", "c", "d", "e"])
        }

        @Test("shows the one left after Command-clicking the other off")
        mutating func single() {
            selection.click("a", .toggle, in: order)

            #expect(selection.single == "c")
        }

        @Test("collapses to one task on an arrow key")
        mutating func step() {
            selection.step(1, in: order)

            #expect(selection.ids == ["d"])
        }
    }

    @Suite("Growing a range from the keyboard")
    struct Extending {
        let order = ListSelectionTests().order
        var selection = ListSelection(ids: ["b"], anchor: "b")

        @Test("adds the next task")
        mutating func down() {
            selection.extend(1, in: order)

            #expect(selection.ids == ["b", "c"])
            #expect(selection.anchor == "b")
        }

        @Test("keeps growing from the far end")
        mutating func twice() {
            selection.extend(1, in: order)
            selection.extend(1, in: order)

            #expect(selection.ids == ["b", "c", "d"])
        }

        @Test("shrinks back towards the anchor")
        mutating func shrink() {
            selection.extend(1, in: order)
            selection.extend(1, in: order)
            selection.extend(-1, in: order)

            #expect(selection.ids == ["b", "c"])
        }

        @Test("grows past the anchor the other way")
        mutating func across() {
            selection.extend(1, in: order)
            selection.extend(-2, in: order)

            #expect(selection.ids == ["a", "b"])
        }

        @Test("stops at the end of the list")
        mutating func clamps() {
            selection.extend(10, in: order)

            #expect(selection.ids == ["b", "c", "d", "e"])
        }

        @Test("starts again from a plain step")
        mutating func step() {
            selection.extend(1, in: order)
            selection.step(1, in: order)
            selection.extend(1, in: order)

            #expect(selection.ids == ["c", "d"])
        }

        @Test("picks as a step does with no anchor")
        mutating func noAnchor() {
            var fresh = ListSelection()
            fresh.extend(1, in: order)

            #expect(fresh.ids == ["a"])
        }
    }

    @Suite("Picked by a list itself, as a Mac's is")
    struct Replaced {
        let order = ListSelectionTests().order
        var selection = ListSelection(ids: ["b"], anchor: "b")

        @Test("anchors on a task picked on its own")
        mutating func single() {
            selection.replace(with: ["d"], in: order)

            #expect(selection.ids == ["d"])
            #expect(selection.anchor == "d")
        }

        @Test("anchors on a task added with Command-click")
        mutating func added() {
            selection.replace(with: ["b", "d"], in: order)

            #expect(selection.anchor == "d")
        }

        @Test("keeps the anchor when a Shift-click grows the range from it")
        mutating func range() {
            selection.replace(with: ["b", "c", "d"], in: order)

            #expect(selection.anchor == "b")
        }

        @Test("moves the anchor to the first task still picked when it's taken out")
        mutating func anchorRemoved() {
            selection = ListSelection(ids: ["b", "d", "e"], anchor: "b")

            selection.replace(with: ["d", "e"], in: order)

            #expect(selection.anchor == "d")
        }

        @Test("clears the anchor when nothing is picked")
        mutating func empty() {
            selection.replace(with: [], in: order)

            #expect(selection.ids.isEmpty)
            #expect(selection.anchor == nil)
        }

        @Test("ends a range grown from the keyboard")
        mutating func end() {
            selection.extend(2, in: order)

            selection.replace(with: ["a"], in: order)

            #expect(selection.end == nil)
        }
    }
}
