import Foundation

/// One day on the Upcoming list.
public struct UpcomingDay: Identifiable, Equatable, Sendable {
    /// `YYYY-MM-DD` on the wall calendar.
    public var date: String
    public var tasks: [TaskItem]

    public var id: String { date }
}

/// Builds the Upcoming list: open tasks from today onwards, grouped by the day they're for.
public enum Upcoming {
    public static func days(
        tasks: [TaskItem],
        categories: [CategoryItem],
        now: Date,
        timeZone: TimeZone
    ) -> [UpcomingDay] {
        let today = Today.localDate(of: now, in: timeZone)
        let rank = Dictionary(
            uniqueKeysWithValues: Today.inTreeOrder(categories).enumerated().map { ($1.id, $0) }
        )
        let order = Today.ordering(categoryRank: rank)
        var byDay: [String: [TaskItem]] = [:]
        for task in tasks where !task.isCompleted {
            // The do date is when you mean to do it, so it places the task ahead of the deadline.
            guard let date = task.doDate ?? task.deadline else { continue }
            let day = Today.localDate(of: date, in: timeZone)
            // Earlier days are overdue, and Today already lists those.
            guard day >= today else { continue }
            byDay[day, default: []].append(task)
        }
        return byDay.keys.sorted().map { day in
            UpcomingDay(date: day, tasks: byDay[day, default: []].sorted(by: order))
        }
    }
}

extension Upcoming {
    /// `days` with the empty days between them filled in, from `start` through at least `count`
    /// days, or further if a task falls later. Days before `start` are left out.
    public static func everyDay(_ days: [UpcomingDay], from start: String, count: Int)
        -> [UpcomingDay]
    {
        var calendar = Calendar(identifier: .gregorian)
        // Whole days on the wall calendar, so no zone's DST change can skip or repeat one.
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .gmt
        let format = Date.ISO8601FormatStyle(timeZone: calendar.timeZone).year().month().day()
        guard let first = try? format.parse(start) else { return days }
        let byDay = Dictionary(days.map { ($0.date, $0.tasks) }, uniquingKeysWith: +)
        let last = max(
            days.last.map(\.date) ?? start,
            calendar.date(byAdding: .day, value: count - 1, to: first).map(format.format) ?? start)
        var filled: [UpcomingDay] = []
        var day = first
        while true {
            let date = format.format(day)
            guard date <= last else { break }
            filled.append(UpcomingDay(date: date, tasks: byDay[date] ?? []))
            guard let next = calendar.date(byAdding: .day, value: 1, to: day) else { break }
            day = next
        }
        return filled
    }
}

/// The shortcuts offered when picking a date.
public enum QuickDate: CaseIterable, Sendable {
    case today
    case tomorrow
    /// The coming Monday, or the one after if today is Monday.
    case nextWeek
    /// The same day next month, or its last day when next month is shorter.
    case nextMonth

    /// `YYYY-MM-DD` on the wall calendar in `timeZone`.
    public func day(now: Date, timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let start = calendar.startOfDay(for: now)
        let days: Int
        switch self {
        case .today:
            days = 0
        case .tomorrow:
            days = 1
        case .nextWeek:
            // Sunday is 1 and Monday is 2 in the Gregorian calendar.
            let untilMonday = (9 - calendar.component(.weekday, from: start)) % 7
            days = untilMonday == 0 ? 7 : untilMonday
        case .nextMonth:
            let date = calendar.date(byAdding: .month, value: 1, to: start) ?? start
            return Today.localDate(of: date, in: timeZone)
        }
        let date = calendar.date(byAdding: .day, value: days, to: start) ?? start
        return Today.localDate(of: date, in: timeZone)
    }
}

extension MemStore {
    public func upcoming(now: Date = Date(), timeZone: TimeZone = .current, focus: Focus = .none)
        throws -> [UpcomingDay]
    {
        Upcoming.days(
            tasks: try tasks().filter(focus.shows), categories: try categories(), now: now,
            timeZone: timeZone)
    }

    /// Open tasks whose title or notes contain `query`, ignoring case and accents, in priority
    /// order.
    public func search(_ query: String, focus: Focus = .none) throws -> [TaskItem] {
        let query = query.trimmingCharacters(in: .whitespaces)
        guard !query.isEmpty else { return [] }
        let rank = Dictionary(
            uniqueKeysWithValues: Today.inTreeOrder(try categories()).enumerated().map {
                ($1.id, $0)
            }
        )
        return try tasks()
            .filter { task in
                !task.isCompleted && focus.shows(task)
                    && (task.title.localizedStandardContains(query)
                        || (task.notes?.localizedStandardContains(query) ?? false))
            }
            .sorted(by: Today.ordering(categoryRank: rank))
    }

    /// How many open tasks each category holds directly, by category ID.
    public func openTaskCounts() throws -> [String: Int] {
        var counts: [String: Int] = [:]
        for task in try tasks() where !task.isCompleted {
            if let categoryId = task.categoryId {
                counts[categoryId, default: 0] += 1
            }
        }
        return counts
    }

    /// The IDs of tasks with at least one alarm.
    public func alarmedTaskIds() throws -> Set<String> {
        Set(try alarms().map(\.taskId))
    }
}
