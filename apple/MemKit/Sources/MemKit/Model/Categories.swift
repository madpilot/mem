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

    /// Moves a category among its siblings so that `index` of them sit before it.
    public func moveCategory(id: String, toSiblingIndex index: Int) throws {
        guard let current = try categories().first(where: { $0.id == id }) else { return }
        let siblings = try placedSiblings(of: id, under: current.parentId)
        let slot = min(max(index, 0), siblings.count)
        let before = slot > 0 ? siblings[slot - 1].position : nil
        let after = slot < siblings.count ? siblings[slot].position : nil
        try write(
            .category, id: id,
            fields: ["position": .string(try FractionalIndex.between(before, after))])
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

extension Today {
    /// How many of a category's siblings sit above the spot it was dropped at in `rows`. Dropping
    /// between another parent's children keeps the category under its own parent, at the nearest
    /// place among its siblings.
    public static func siblingIndex(of id: String, droppedAt offset: Int, in rows: [OutlineRow])
        -> Int
    {
        guard let moved = rows.first(where: { $0.id == id })?.category else { return 0 }
        return rows.prefix(offset).filter {
            $0.category.parentId == moved.parentId && $0.id != id && !$0.category.isInbox
        }.count
    }
}
