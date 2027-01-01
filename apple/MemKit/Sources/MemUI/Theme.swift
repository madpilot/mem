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

extension DayText {
    static func tone(_ day: String, now: Date = Date()) -> DateTone {
        let today = Today.localDate(of: now, in: .current)
        if day < today {
            return .overdue
        }
        return day == today ? .today : .later
    }
}

extension TaskDateText {
    static func tone(_ date: TaskDate, now: Date = Date()) -> DateTone {
        DayText.tone(Today.localDate(of: date, in: .current), now: now)
    }
}
