import Foundation

/// The keys a task list answers to while it has the keyboard, after Todoist's: single letters for
/// the common changes, and G then a letter to go to a list. A text field with the cursor takes
/// its keys first, so none of these get in the way of typing.
public struct ListShortcuts: Sendable {
    /// What a key asks the list to do.
    public enum Command: Equatable, Sendable {
        /// Picks the task this many places down the list, or up when negative.
        case step(Int)
        /// Grows or shrinks the picked range this many places, down or up.
        case extend(Int)
        case first
        case last
        case open
        /// Drops a bulk selection, or closes the open task.
        case back
        case delete
        /// Completes, or reopens, the picked tasks.
        case complete
        /// Starts picking several tasks with the open one, or adds the task the keys are on to
        /// those picked, or takes it out.
        case togglePicked
        case schedule
        case clearDoDate
        case priority(Int)
        case choosePriority
        case move
        /// Shows or hides the sub-tasks of the task the keys are on.
        case toggleSubTasks
        /// Opens the list's own "Add task" row.
        case addInList
        case quickAdd
        case search
        case toggleSidebar
        case go(Destination)
        /// Moves Upcoming this many weeks on, or back when negative.
        case week(Int)
        case showShortcuts
        /// G, waiting for the letter that says where to go.
        case awaitDestination
    }

    public enum Destination: Equatable, Sendable {
        case inbox
        case today
        case upcoming
    }

    public enum Key: Equatable, Sendable {
        /// A key that types, as the keyboard layout types it without Shift.
        case character(Character)
        case up
        case down
        case left
        case right
        case `return`
        case escape
        case delete
    }

    public struct Modifiers: OptionSet, Sendable {
        public let rawValue: Int

        public init(rawValue: Int) {
            self.rawValue = rawValue
        }

        public static let shift = Modifiers(rawValue: 1 << 0)
        public static let command = Modifiers(rawValue: 1 << 1)
        public static let option = Modifiers(rawValue: 1 << 2)
        public static let control = Modifiers(rawValue: 1 << 3)
    }

    /// How long G waits for the letter that says where to go.
    public static let goWindow: TimeInterval = 1.5

    private var goPressedAt: Date?

    public init() {}

    /// The command for `key`, or `nil` when the list should leave the key alone. A letter is
    /// matched without regard to Caps Lock; only Shift changes what it does.
    public mutating func command(for key: Key, modifiers: Modifiers, at now: Date = Date())
        -> Command?
    {
        let goPressedAt = self.goPressedAt
        self.goPressedAt = nil
        if let goPressedAt, now.timeIntervalSince(goPressedAt) <= Self.goWindow,
            modifiers.isDisjoint(with: [.command, .option, .control]),
            case .character(let character) = key
        {
            return destination(character).map(Command.go)
        }

        let shift = modifiers.contains(.shift)
        let others = modifiers.subtracting(.shift)
        switch key {
        case .up where others == .command:
            return .first
        case .down where others == .command:
            return .last
        case .up where modifiers.isEmpty:
            return .step(-1)
        case .down where modifiers.isEmpty:
            return .step(1)
        case .up where modifiers == .shift:
            return .extend(-1)
        case .down where modifiers == .shift:
            return .extend(1)
        case .left where modifiers == .shift:
            return .week(-1)
        case .right where modifiers == .shift:
            return .week(1)
        case .return where modifiers.isEmpty:
            return .open
        case .escape where modifiers.isEmpty:
            return .back
        case .delete where modifiers.isEmpty:
            return .delete
        case .character(let character) where others.isEmpty:
            return typed(Character(character.lowercased()), shift: shift, at: now)
        default:
            return nil
        }
    }

    private mutating func typed(_ character: Character, shift: Bool, at now: Date) -> Command? {
        switch (character, shift) {
        case ("j", false): return .step(1)
        case ("k", false): return .step(-1)
        case ("j", true): return .extend(1)
        case ("k", true): return .extend(-1)
        case ("e", false): return .complete
        case ("e", true): return .toggleSubTasks
        case ("x", false): return .togglePicked
        case ("t", false): return .schedule
        case ("t", true): return .clearDoDate
        case ("1", false): return .priority(1)
        case ("2", false): return .priority(2)
        case ("3", false): return .priority(3)
        case ("4", false): return .priority(4)
        case ("y", false): return .choosePriority
        case ("v", false): return .move
        case ("a", false): return .addInList
        case ("q", false): return .quickAdd
        case ("f", false), ("/", false): return .search
        case ("m", false): return .toggleSidebar
        case ("?", _): return .showShortcuts
        case ("g", false):
            goPressedAt = now
            return .awaitDestination
        default: return nil
        }
    }

    private func destination(_ character: Character) -> Destination? {
        switch character.lowercased() {
        case "i": return .inbox
        case "t": return .today
        case "u": return .upcoming
        default: return nil
        }
    }
}
