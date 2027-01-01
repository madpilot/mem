import MemKit
import SwiftUI

enum Theme {
    /// mem's own colour, kept clear of the four priority colours so a tinted control never reads
    /// as a priority.
    static let accent = Color(red: 0.05, green: 0.55, blue: 0.52)
    static let today = Color(red: 0.16, green: 0.6, blue: 0.27)
}

enum Priority {
    static func color(_ priority: Int) -> Color {
        switch priority {
        case 1: .red
        case 2: .orange
        case 3: .blue
        default: .gray
        }
    }

    static func name(_ priority: Int) -> String {
        "P\(priority)"
    }
}

/// How a date reads against today, which sets its colour.
enum DateTone {
    case overdue
    case today
    case later

    var color: Color {
        switch self {
        case .overdue: .red
        case .today: Theme.today
        case .later: .secondary
        }
    }
}

/// Dates as the lists show them: relative to today where that's shorter.
enum DayText {
    /// `day`, a `YYYY-MM-DD` string, as a date at noon local time, clear of DST changes at midnight.
    static func date(_ day: String) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return Calendar.current.date(
            from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }

    static func daysFromToday(_ day: String, now: Date = Date()) -> Int? {
        guard let date = date(day) else { return nil }
        let calendar = Calendar.current
        return calendar.dateComponents(
            [.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: date)
        ).day
    }

    /// "Today", "Tomorrow", a weekday within the week ahead, or a short date.
    static func relative(_ day: String, now: Date = Date()) -> String {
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
    static func header(_ day: String, now: Date = Date()) -> String {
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

    static func tone(_ day: String, now: Date = Date()) -> DateTone {
        let today = Today.localDate(of: now, in: .current)
        if day < today {
            return .overdue
        }
        return day == today ? .today : .later
    }
}

enum TaskDateText {
    /// A do date or deadline relative to today, with its time if it has one.
    static func describe(_ date: TaskDate, now: Date = Date()) -> String {
        let day = Today.localDate(of: date, in: .current)
        guard let time = time(of: date) else { return DayText.relative(day, now: now) }
        return
            "\(DayText.relative(day, now: now)) \(time.formatted(date: .omitted, time: .shortened))"
    }

    static func tone(_ date: TaskDate, now: Date = Date()) -> DateTone {
        DayText.tone(Today.localDate(of: date, in: .current), now: now)
    }

    /// The moment a dated task is due, or `nil` for a date with no time.
    static func time(of date: TaskDate) -> Date? {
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
