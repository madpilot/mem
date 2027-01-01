/// The tasks picked in a list with a pointer and keyboard, as on the Mac: one open task, or
/// several for a bulk change.
public struct ListSelection: Equatable, Sendable {
    public private(set) var ids: Set<String>
    /// Where a Shift-click range and the arrow keys start from: the last task picked on its own.
    public private(set) var anchor: String?
    /// The far end of a range grown from the keyboard, which moves while the anchor stays put.
    public private(set) var end: String?

    public enum Click: Sendable {
        /// Picks only this task.
        case plain
        /// Adds or removes this task, as Command-click does.
        case toggle
        /// Adds every task from the anchor to this one, as Shift-click does.
        case extend
    }

    public init(ids: Set<String> = [], anchor: String? = nil, end: String? = nil) {
        self.ids = ids
        self.anchor = anchor
        self.end = end
    }

    /// The task to show on its own, when exactly one is picked.
    public var single: String? {
        ids.count == 1 ? ids.first : nil
    }

    /// Applies a click on `id`, where `order` is the list's tasks as shown.
    public mutating func click(_ id: String, _ click: Click, in order: [String]) {
        end = nil
        switch click {
        case .plain:
            pickOnly(id)
        case .toggle:
            if ids.contains(id) {
                ids.remove(id)
            } else {
                ids.insert(id)
            }
            anchor = id
        case .extend:
            // With nothing to extend from, Shift-click picks like a plain click, as in Finder.
            guard let anchor, let from = order.firstIndex(of: anchor),
                let to = order.firstIndex(of: id)
            else {
                pickOnly(id)
                return
            }
            // The anchor stays put, so a second Shift-click grows or shrinks the same range.
            ids.formUnion(order[min(from, to)...max(from, to)])
        }
    }

    /// Picks the task `offset` places from the anchor, as the arrow keys do. With no anchor in
    /// the list, moving down starts at the top and moving up at the bottom.
    public mutating func step(_ offset: Int, in order: [String]) {
        guard !order.isEmpty else { return }
        let next: Int
        if let anchor, let index = order.firstIndex(of: anchor) {
            next = min(max(index + offset, 0), order.count - 1)
        } else {
            next = offset > 0 ? 0 : order.count - 1
        }
        pickOnly(order[next])
    }

    /// Grows or shrinks the range from the anchor by `offset` places, as Shift and an arrow key
    /// do. With no anchor in the list it picks as a plain step does.
    public mutating func extend(_ offset: Int, in order: [String]) {
        guard let anchor, let from = order.firstIndex(of: anchor) else {
            step(offset, in: order)
            return
        }
        let current = end.flatMap(order.firstIndex(of:)) ?? from
        let to = min(max(current + offset, 0), order.count - 1)
        ids = Set(order[min(from, to)...max(from, to)])
        end = order[to]
    }

    /// Takes the tasks a list picked itself, as a Mac's does, where `order` is the list's tasks
    /// as shown. The anchor moves to a task picked on its own or added to the others, and
    /// otherwise stays put, so the keys carry on from where the pointer left off.
    public mutating func replace(with picked: Set<String>, in order: [String]) {
        let added = picked.subtracting(ids)
        ids = picked
        end = nil
        if picked.count == 1 {
            anchor = picked.first
        } else if added.count == 1 {
            anchor = added.first
        } else if let anchor, picked.contains(anchor) {
            return
        } else {
            anchor = order.first(where: picked.contains)
        }
    }

    private mutating func pickOnly(_ id: String) {
        end = nil
        ids = [id]
        anchor = id
    }
}
