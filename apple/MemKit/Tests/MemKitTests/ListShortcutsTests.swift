import Foundation
import Testing

@testable import MemKit

@Suite("Keyboard shortcuts in a task list")
struct ListShortcutsTests {
    @Suite("With no key before")
    struct Fresh {
        var shortcuts = ListShortcuts()

        @Test(
            "maps a letter to its command",
            arguments: [
                ("j", ListShortcuts.Command.step(1)),
                ("k", .step(-1)),
                ("e", .complete),
                ("x", .togglePicked),
                ("t", .schedule),
                ("1", .priority(1)),
                ("4", .priority(4)),
                ("y", .choosePriority),
                ("v", .move),
                ("a", .addInList),
                ("q", .quickAdd),
                ("f", .search),
                ("/", .search),
                ("m", .toggleSidebar),
                ("?", .showShortcuts),
            ] as [(Character, ListShortcuts.Command)])
        mutating func letter(_ character: Character, _ command: ListShortcuts.Command) {
            #expect(shortcuts.command(for: .character(character), modifiers: []) == command)
        }

        @Test("treats a Caps Lock capital as the plain letter")
        mutating func capsLock() {
            #expect(shortcuts.command(for: .character("E"), modifiers: []) == .complete)
        }

        @Test("maps Shift-T to clearing the do date")
        mutating func shiftT() {
            #expect(shortcuts.command(for: .character("T"), modifiers: .shift) == .clearDoDate)
        }

        @Test("maps Shift-J and Shift-K to growing the picked range")
        mutating func shiftJK() {
            #expect(shortcuts.command(for: .character("J"), modifiers: .shift) == .extend(1))
            #expect(shortcuts.command(for: .character("K"), modifiers: .shift) == .extend(-1))
        }

        @Test("maps Shift-E to showing or hiding sub-tasks")
        mutating func shiftE() {
            #expect(shortcuts.command(for: .character("E"), modifiers: .shift) == .toggleSubTasks)
        }

        @Test("leaves a letter with Command alone")
        mutating func commandLetter() {
            #expect(shortcuts.command(for: .character("e"), modifiers: .command) == nil)
        }

        @Test("leaves a letter with Option alone")
        mutating func optionLetter() {
            #expect(shortcuts.command(for: .character("e"), modifiers: .option) == nil)
        }

        @Test("leaves an unused letter alone")
        mutating func unused() {
            #expect(shortcuts.command(for: .character("b"), modifiers: []) == nil)
        }

        @Test(
            "maps the keys that aren't letters",
            arguments: [
                (ListShortcuts.Key.up, ListShortcuts.Modifiers(), ListShortcuts.Command.step(-1)),
                (.down, [], .step(1)),
                (.up, .shift, .extend(-1)),
                (.down, .shift, .extend(1)),
                (.up, .command, .first),
                (.down, .command, .last),
                (.left, .shift, .week(-1)),
                (.right, .shift, .week(1)),
                (.return, [], .open),
                (.escape, [], .back),
                (.delete, [], .delete),
            ] as [(ListShortcuts.Key, ListShortcuts.Modifiers, ListShortcuts.Command)])
        mutating func special(
            _ key: ListShortcuts.Key, _ modifiers: ListShortcuts.Modifiers,
            _ command: ListShortcuts.Command
        ) {
            #expect(shortcuts.command(for: key, modifiers: modifiers) == command)
        }

        @Test("leaves a plain left arrow alone")
        mutating func left() {
            #expect(shortcuts.command(for: .left, modifiers: []) == nil)
        }

        @Test("waits for a destination after G")
        mutating func go() {
            #expect(shortcuts.command(for: .character("g"), modifiers: []) == .awaitDestination)
        }
    }

    @Suite("After G")
    struct AfterGo {
        let pressed = Date(timeIntervalSince1970: 1_000)
        var shortcuts = ListShortcuts()

        init() {
            _ = shortcuts.command(for: .character("g"), modifiers: [], at: pressed)
        }

        @Test(
            "goes to the list the letter names",
            arguments: [
                ("i", ListShortcuts.Destination.inbox),
                ("t", .today),
                ("u", .upcoming),
            ] as [(Character, ListShortcuts.Destination)])
        mutating func destination(_ character: Character, _ destination: ListShortcuts.Destination)
        {
            let command = shortcuts.command(
                for: .character(character), modifiers: [], at: pressed + 1)

            #expect(command == .go(destination))
        }

        @Test("does nothing for a letter that names no list")
        mutating func unknown() {
            #expect(shortcuts.command(for: .character("e"), modifiers: [], at: pressed + 1) == nil)
        }

        @Test("treats the letter as its own shortcut once G has timed out")
        mutating func timedOut() {
            let late = pressed + ListShortcuts.goWindow + 1

            #expect(shortcuts.command(for: .character("t"), modifiers: [], at: late) == .schedule)
        }

        @Test("forgets G after one key")
        mutating func once() {
            _ = shortcuts.command(for: .character("b"), modifiers: [], at: pressed + 1)

            #expect(
                shortcuts.command(for: .character("t"), modifiers: [], at: pressed + 1)
                    == .schedule)
        }
    }
}
