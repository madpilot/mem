import Foundation

/// Builds the Today list the same way the server's `GET /v1/today` does: open tasks whose do date
/// or deadline is today or earlier, in priority order, then category tree order, then position.
public enum Today {
    public static func entries(
        tasks: [TaskItem],
        categories: [CategoryItem],
        now: Date,
        timeZone: TimeZone
    ) -> [TodayEntry] {
        let today = localDate(of: now, in: timeZone)
        let rank = Dictionary(
            uniqueKeysWithValues: inTreeOrder(categories).enumerated().map { ($1.id, $0) }
        )
        let entries = tasks.compactMap { task -> TodayEntry? in
            guard !task.isCompleted else { return nil }
            let dates = [task.doDate, task.deadline].compactMap { $0 }.map {
                localDate(of: $0, in: timeZone)
            }
            guard dates.contains(where: { $0 <= today }) else { return nil }
            let deadline = task.deadline.map { localDate(of: $0, in: timeZone) }
            return TodayEntry(
                task: task, overdue: dates.contains { $0 < today },
                deadlineDue: deadline.map { $0 <= today } ?? false)
        }
        let order = ordering(categoryRank: rank)
        return entries.sorted { order($0.task, $1.task) }
    }

    /// Priority first, then category tree order, then manual position. Tasks the server hasn't
    /// placed yet go last in their group.
    static func ordering(categoryRank rank: [String: Int]) -> (TaskItem, TaskItem) -> Bool {
        { a, b in
            if a.priority != b.priority {
                return a.priority < b.priority
            }
            let rankA = a.categoryId.flatMap { rank[$0] } ?? Int.max
            let rankB = b.categoryId.flatMap { rank[$0] } ?? Int.max
            if rankA != rankB {
                return rankA < rankB
            }
            if a.position != b.position {
                return precedes(a.position ?? "~", b.position ?? "~")
            }
            return precedes(a.id, b.id)
        }
    }

    /// The category tree in display order, with each category's depth below the root.
    public static func outline(_ categories: [CategoryItem]) -> [OutlineRow] {
        let parents = Dictionary(uniqueKeysWithValues: categories.map { ($0.id, $0.parentId) })
        return inTreeOrder(categories).map { category in
            var depth = 0
            var parent = category.parentId
            // Bounded by the number of categories, in case a sync ever delivers a cycle.
            while let id = parent, depth < categories.count {
                depth += 1
                parent = parents[id] ?? nil
            }
            return OutlineRow(category: category, depth: depth)
        }
    }

    /// Depth-first, siblings by position, with the Inbox first, as the server orders them.
    public static func inTreeOrder(_ categories: [CategoryItem]) -> [CategoryItem] {
        let children = Dictionary(grouping: categories) { $0.parentId ?? "" }
        let bySibling: (CategoryItem, CategoryItem) -> Bool = { a, b in
            a.position == b.position ? precedes(a.id, b.id) : precedes(a.position, b.position)
        }
        var ordered: [CategoryItem] = []
        func visit(_ parentId: String) {
            for category in (children[parentId] ?? []).sorted(by: bySibling) {
                ordered.append(category)
                visit(category.id)
            }
        }
        if let inbox = categories.first(where: \.isInbox) {
            ordered.append(inbox)
        }
        for root in (children[""] ?? []).filter({ !$0.isInbox }).sorted(by: bySibling) {
            ordered.append(root)
            visit(root.id)
        }
        return ordered
    }

    // Positions are compared byte by byte, as Postgres compares them with COLLATE "C". Swift's
    // String ordering follows Unicode rules instead.
    static func precedes(_ a: String, _ b: String) -> Bool {
        a.utf8.lexicographicallyPrecedes(b.utf8)
    }

    /// `YYYY-MM-DD` on the wall calendar in `timeZone`.
    public static func localDate(of date: Date, in timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// `YYYY-MM-DD` of a do date or deadline on the wall calendar in `timeZone`. Floating dates
    /// keep their own day; instants land on the day they fall in there.
    public static func localDate(of date: TaskDate, in timeZone: TimeZone) -> String {
        switch date {
        case .floatingDate(let day), .floatingDateTime(let day, _):
            return day
        case .instant(let instant):
            let parsed = try? Date(
                instant, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
            let fallback = try? Date(instant, strategy: Date.ISO8601FormatStyle())
            return (parsed ?? fallback).map { localDate(of: $0, in: timeZone) } ?? ""
        }
    }
}

extension Today {
    /// How Siri reads Today aloud: the count, and the first few titles in list order.
    public static func spoken(
        _ entries: [TodayEntry], naming limit: Int = 3, locale: Locale = .current
    ) -> String {
        let titles = entries.prefix(limit).map(\.task.title)
            .formatted(.list(type: .and).locale(locale))
        switch entries.count {
        case 0:
            return "Nothing's left for Today."
        case 1:
            return "One task for Today: \(titles)."
        case ...limit:
            return "\(entries.count) tasks for Today: \(titles)."
        default:
            return "\(entries.count) tasks for Today. The first \(limit) are \(titles)."
        }
    }
}
