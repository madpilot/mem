import Foundation

/// A named set of hidden categories, which an iOS Focus filter applies. Read from its synced row.
public struct FocusProfileItem: Identifiable, Equatable, Hashable, Sendable {
    public var id: String
    public var name: String
    /// Hidden along with their descendants. IDs of categories deleted since are ignored.
    public var hiddenCategoryIds: [String]
    /// Post a summary of Today when a Focus turns this profile on.
    public var notifyOnActivate: Bool

    public init?(row: SyncedRow) {
        guard row.entity == .focusProfile, !row.isDeleted,
            let name = row.fields["name"]?.stringValue
        else {
            return nil
        }
        id = row.id
        self.name = name
        if case .array(let ids) = row.fields["hiddenCategoryIds"] {
            hiddenCategoryIds = ids.compactMap(\.stringValue)
        } else {
            hiddenCategoryIds = []
        }
        notifyOnActivate = row.fields["notifyOnActivate"]?.boolValue ?? false
    }
}

/// What the active focus profile hides. With no profile active, everything shows.
public struct Focus: Equatable, Sendable {
    public var profile: FocusProfileItem?
    /// The profile's hidden categories and every category beneath them.
    public var hiddenCategoryIds: Set<String>

    public static let none = Focus(profile: nil, categories: [])

    public init(profile: FocusProfileItem?, categories: [CategoryItem]) {
        self.profile = profile
        guard let profile else {
            hiddenCategoryIds = []
            return
        }
        let children = Dictionary(grouping: categories) { $0.parentId ?? "" }
        let live = Set(categories.map(\.id))
        var hidden = Set<String>()
        var queue = profile.hiddenCategoryIds.filter(live.contains)
        // The visited check also stops a cycle, should a sync ever deliver one.
        while let id = queue.popLast() {
            guard hidden.insert(id).inserted else { continue }
            queue += (children[id] ?? []).map(\.id)
        }
        hiddenCategoryIds = hidden
    }

    public func shows(_ task: TaskItem) -> Bool {
        guard let categoryId = task.categoryId else { return true }
        return !hiddenCategoryIds.contains(categoryId)
    }

    public func shows(_ category: CategoryItem) -> Bool {
        !hiddenCategoryIds.contains(category.id)
    }

    /// What the notification says when a Focus turns the profile on: how many tasks are left for
    /// Today, and which top-level categories they're in.
    public static func summary(of today: [TodayEntry], categories: [CategoryItem]) -> String {
        guard !today.isEmpty else { return "Nothing left for Today" }
        let parents = Dictionary(uniqueKeysWithValues: categories.map { ($0.id, $0.parentId) })
        func root(of id: String) -> String {
            var current = id
            var steps = 0
            // Bounded by the number of categories, in case a sync ever delivers a cycle.
            while let parent = parents[current] ?? nil, steps < categories.count {
                current = parent
                steps += 1
            }
            return current
        }
        let roots = Set(today.compactMap { $0.task.categoryId.map(root(of:)) })
        let names = Today.inTreeOrder(categories).filter { roots.contains($0.id) }.map(\.name)
        let count = today.count == 1 ? "1 task" : "\(today.count) tasks"
        guard !names.isEmpty else { return "\(count) for Today" }
        return "\(count) for Today in \(names.formatted(.list(type: .and)))"
    }
}

extension MemStore {
    /// Limits the server holds focus profiles to.
    public enum FocusProfileLimits {
        public static let nameLength = 100
    }

    /// Every focus profile, by name.
    public func focusProfiles() throws -> [FocusProfileItem] {
        try rows(.focusProfile).compactMap(FocusProfileItem.init(row:))
            .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    /// What the profile with `profileId` hides. A profile deleted since, or none, hides nothing.
    public func focus(profileId: String?) throws -> Focus {
        guard let profileId,
            let profile = try focusProfiles().first(where: { $0.id == profileId })
        else {
            return .none
        }
        return Focus(profile: profile, categories: try categories())
    }

    /// The alarms `focus` held back that came due after `start` and up to `end`: the ones to
    /// deliver now that it has ended.
    public func heldAlarms(
        by focus: Focus, after start: Date, through end: Date = Date(),
        timeZone: TimeZone = .current
    ) throws -> [ScheduledAlarm] {
        AlarmSchedule.due(
            alarms: try alarms(), tasks: try tasks().filter { !focus.shows($0) }, after: start,
            through: end, timeZone: timeZone)
    }

    /// Saves a new focus profile. Returns its ID. The name is cut to the length the server
    /// accepts.
    @discardableResult
    public func addFocusProfile(
        name: String, hiddenCategoryIds: [String], notifyOnActivate: Bool,
        id: String = UUID().uuidString.lowercased()
    ) throws -> String {
        try write(
            .focusProfile, id: id,
            fields: [
                "name": .string(String(name.prefix(FocusProfileLimits.nameLength))),
                "hiddenCategoryIds": .array(hiddenCategoryIds.map(JSONValue.string)),
                "notifyOnActivate": .bool(notifyOnActivate),
            ])
        return id
    }

    /// Writes only the fields that differ from the profile's current values, so an unchanged
    /// field keeps its stamp and can't override an edit from another device.
    public func editFocusProfile(
        id: String, name: String, hiddenCategoryIds: [String], notifyOnActivate: Bool
    ) throws {
        guard let current = try focusProfiles().first(where: { $0.id == id }) else { return }
        var fields: [String: JSONValue] = [:]
        let trimmed = String(name.prefix(FocusProfileLimits.nameLength))
        if trimmed != current.name {
            fields["name"] = .string(trimmed)
        }
        if Set(hiddenCategoryIds) != Set(current.hiddenCategoryIds) {
            fields["hiddenCategoryIds"] = .array(hiddenCategoryIds.map(JSONValue.string))
        }
        if notifyOnActivate != current.notifyOnActivate {
            fields["notifyOnActivate"] = .bool(notifyOnActivate)
        }
        guard !fields.isEmpty else { return }
        try write(.focusProfile, id: id, fields: fields)
    }

    /// Whether another focus profile already has `name`, ignoring case, as the server checks.
    public func focusProfileNameTaken(_ name: String, except id: String?) throws -> Bool {
        try focusProfiles().contains {
            $0.id != id && $0.name.localizedCaseInsensitiveCompare(name) == .orderedSame
        }
    }
}
