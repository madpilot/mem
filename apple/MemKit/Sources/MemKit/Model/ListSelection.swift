/// The tasks picked in a list with a pointer and keyboard, as on the Mac: one open task, or
/// several for a bulk change.
public struct ListSelection: Equatable, Sendable {
    public private(set) var ids: Set<String>
    /// Where a Shift-click range and the arrow keys start from: the last task picked on its own.
    public private(set) var anchor: String?

    public enum Click: Sendable {
        /// Picks only this task.
        case plain
        /// Adds or removes this task, as Command-click does.
        case toggle
        /// Adds every task from the anchor to this one, as Shift-click does.
        case extend
    }

    public init(ids: Set<String> = [], anchor: String? = nil) {
        self.ids = ids
        self.anchor = anchor
    }

    /// The task to show on its own, when exactly one is picked.
    public var single: String? {
        ids.count == 1 ? ids.first : nil
    }

    /// Applies a click on `id`, where `order` is the list's tasks as shown.
    public mutating func click(_ id: String, _ click: Click, in order: [String]) {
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

    private mutating func pickOnly(_ id: String) {
        ids = [id]
        anchor = id
    }
}
