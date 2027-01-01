import Foundation

/// Dates as the lists show them: relative to today where that's shorter.
public enum DayText {
    /// `day`, a `YYYY-MM-DD` string, as a date at noon local time, clear of DST changes at midnight.
    public static func date(_ day: String) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return Calendar.current.date(
            from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }

    public static func daysFromToday(_ day: String, now: Date = Date()) -> Int? {
        guard let date = date(day) else { return nil }
        let calendar = Calendar.current
        return calendar.dateComponents(
            [.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: date)
        ).day
    }

    /// "Today", "Tomorrow", a weekday within the week ahead, or a short date.
    public static func relative(_ day: String, now: Date = Date()) -> String {
        guard let date = date(day), let offset = daysFromToday(day, now: now) else { return day }
        switch offset {
        case -1: return "Yesterday"
        case 0: return "Today"
        case 1: return "Tomorrow"
        case 2...6: return date.formatted(.dateTime.weekday(.wide))
        default: return date.formatted(.dateTime.day().month(.abbreviated))
        }
    }

    /// A section header: "1 Jan · Today · Friday".
    public static func header(_ day: String, now: Date = Date()) -> String {
        guard let date = date(day) else { return day }
        var parts = [date.formatted(.dateTime.day().month(.abbreviated))]
        switch daysFromToday(day, now: now) {
        case 0: parts.append("Today")
        case 1: parts.append("Tomorrow")
        default: break
        }
        parts.append(date.formatted(.dateTime.weekday(.wide)))
        return parts.joined(separator: " · ")
    }

}

public enum TaskDateText {
    /// A do date or deadline relative to today, with its time if it has one.
    public static func describe(_ date: TaskDate, now: Date = Date()) -> String {
        let day = Today.localDate(of: date, in: .current)
        guard let time = time(of: date) else { return DayText.relative(day, now: now) }
        return
            "\(DayText.relative(day, now: now)) \(time.formatted(date: .omitted, time: .shortened))"
    }

    /// The moment a dated task is due, or `nil` for a date with no time.
    public static func time(of date: TaskDate) -> Date? {
        switch date {
        case .floatingDate:
            return nil
        case .floatingDateTime(let day, let time):
            let parts = time.split(separator: ":").compactMap { Int($0) }
            guard let noon = DayText.date(day), parts.count == 2 else { return nil }
            return Calendar.current.date(
                bySettingHour: parts[0], minute: parts[1], second: 0, of: noon)
        case .instant(let instant):
            return Instant.parse(instant)
        }
    }
}

/// Reminders as the task views describe them.
public enum AlarmText {
    public static func describe(_ trigger: AlarmItem.Trigger) -> String {
        switch trigger {
        case .at(let date):
            return TaskDateText.describe(date)
        case .relative(let anchor, let offsetMinutes):
            let target = anchor == .doDate ? "do date" : "deadline"
            if offsetMinutes == 0 {
                return "At the \(target)"
            }
            let direction = offsetMinutes < 0 ? "before" : "after"
            return "\(duration(abs(offsetMinutes))) \(direction) the \(target)"
        case .location(_, let onArrival):
            return onArrival ? "Arriving at a place" : "Leaving a place"
        }
    }

    public static func duration(_ minutes: Int) -> String {
        let days = minutes / (24 * 60)
        if minutes % (24 * 60) == 0 {
            return days == 1 ? "1 day" : "\(days) days"
        }
        if minutes % 60 == 0 {
            return minutes == 60 ? "1 hour" : "\(minutes / 60) hours"
        }
        return "\(minutes) min"
    }
}
