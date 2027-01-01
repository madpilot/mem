import Foundation

extension MemStore {
    /// Limits the server holds categories to.
    public enum CategoryLimits {
        public static let nameLength = 100
    }

    /// Adds a category at the end of its siblings. Returns its ID. The server picks the position,
    /// so two devices adding at once don't land on the same key.
    @discardableResult
    public func addCategory(
        name: String, parentId: String?, id: String = UUID().uuidString.lowercased()
    ) throws -> String {
        try write(
            .category, id: id,
            fields: [
                "name": .string(String(name.prefix(CategoryLimits.nameLength))),
                "parentId": parentId.map(JSONValue.string) ?? .null,
            ])
        return id
    }

    /// Renames a category, and moves it to the end of its new parent's children if that changed.
    public func editCategory(id: String, name: String, parentId: String?) throws {
        guard let current = try categories().first(where: { $0.id == id }) else { return }
        var fields: [String: JSONValue] = [:]
        let trimmed = String(name.prefix(CategoryLimits.nameLength))
        if trimmed != current.name {
            fields["name"] = .string(trimmed)
        }
        if parentId != current.parentId {
            fields["parentId"] = parentId.map(JSONValue.string) ?? .null
            let last = try placedSiblings(of: id, under: parentId).last?.position
            fields["position"] = .string(try FractionalIndex.between(last, nil))
        }
        if !fields.isEmpty {
            try write(.category, id: id, fields: fields)
        }
    }

    /// Moves a category under `parentId`, straight after the sibling `afterId`, or first when
    /// `afterId` is `nil`.
    public func moveCategory(id: String, into parentId: String?, after afterId: String?) throws {
        guard let current = try categories().first(where: { $0.id == id }) else { return }
        let siblings = try placedSiblings(of: id, under: parentId)
        var slot = 0
        if let afterId {
            // A sibling with no position yet sorts last, so the category goes last too.
            slot = siblings.firstIndex { $0.id == afterId }.map { $0 + 1 } ?? siblings.count
        }
        let before = slot > 0 ? siblings[slot - 1].position : nil
        let after = slot < siblings.count ? siblings[slot].position : nil
        var fields: [String: JSONValue] = [
            "position": .string(try FractionalIndex.between(before, after))
        ]
        if parentId != current.parentId {
            fields["parentId"] = parentId.map(JSONValue.string) ?? .null
        }
        try write(.category, id: id, fields: fields)
    }

    /// Whether the server will accept deleting a category. It refuses the Inbox, and, until
    /// issue #1 decides where their contents go, a category with open tasks or child categories.
    public func canDeleteCategory(id: String) throws -> Bool {
        let categories = try categories()
        guard let category = categories.first(where: { $0.id == id }), !category.isInbox else {
            return false
        }
        let hasChildren = categories.contains { $0.parentId == id }
        let hasOpenTasks = try tasks().contains { $0.categoryId == id && !$0.isCompleted }
        return !hasChildren && !hasOpenTasks
    }

    /// Whether another category already has this name. Names are unique ignoring case and parent.
    public func categoryNameTaken(_ name: String, except id: String?) throws -> Bool {
        try categories().contains {
            $0.id != id && $0.name.caseInsensitiveCompare(name) == .orderedSame
        }
    }

    // A category added on this device has no position until it syncs, so it can't anchor a key.
    private func placedSiblings(of id: String, under parentId: String?) throws -> [CategoryItem] {
        try categories()
            .filter { $0.parentId == parentId && $0.id != id && !$0.isInbox && $0.position != "~" }
            .sorted { a, b in
                a.position == b.position
                    ? Today.precedes(a.id, b.id) : Today.precedes(a.position, b.position)
            }
    }
}

/// Where a dragged category lands: under which parent, and after which sibling.
public struct CategoryDrop: Equatable, Sendable {
    public var parentId: String?
    /// The sibling it goes straight after, or `nil` to go first.
    public var afterId: String?

    public init(parentId: String?, afterId: String?) {
        self.parentId = parentId
        self.afterId = afterId
    }
}

/// Dropping a dragged category into an outline. `rows` is the outline as shown, less the dragged
/// category and everything beneath it, so it can't land inside itself. A gap is a place between
/// rows: gap 0 is above the first row, and gap `rows.count` is below the last.
extension Today {
    /// The outline without a category and everything beneath it.
    public static func removingSubtree(of id: String, from rows: [OutlineRow]) -> [OutlineRow] {
        var below: Int?
        return rows.filter { row in
            if let depth = below {
                if row.depth > depth { return false }
                below = nil
            }
            if row.id == id {
                below = row.depth
                return false
            }
            return true
        }
    }

    /// The depths a category can take in a gap. It can be a child of the row above, or close off
    /// levels down to the depth of the row below, which would otherwise lose its parent.
    public static func dropDepths(at gap: Int, in rows: [OutlineRow]) -> ClosedRange<Int> {
        let lowest = gap < rows.count ? rows[gap].depth : 0
        let highest = gap > 0 ? rows[gap - 1].depth + 1 : 0
        return lowest...max(lowest, highest)
    }

    /// Where a category dropped in a gap at a depth lands.
    public static func drop(at gap: Int, depth: Int, in rows: [OutlineRow]) -> CategoryDrop {
        for row in rows.prefix(gap).reversed() {
            if row.depth == depth {
                return CategoryDrop(parentId: row.category.parentId, afterId: row.id)
            }
            if row.depth < depth {
                return CategoryDrop(parentId: row.id, afterId: nil)
            }
        }
        return CategoryDrop(parentId: nil, afterId: nil)
    }
}
