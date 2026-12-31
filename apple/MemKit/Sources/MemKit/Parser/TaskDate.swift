import Foundation

/// A do date or deadline. Matches `TaskDate` in the OpenAPI document.
public enum TaskDate: Codable, Equatable, Hashable, Sendable {
    /// A calendar date, `YYYY-MM-DD`, that follows you across time zones.
    case floatingDate(date: String)
    /// A wall-clock date and `HH:MM` time that follow you across time zones.
    case floatingDateTime(date: String, time: String)
    /// A fixed point in time, as an RFC 3339 instant in UTC.
    case instant(String)

    private enum CodingKeys: String, CodingKey {
        case kind, date, time, instant
    }

    private enum Kind: String, Codable {
        case floatingDate, floatingDateTime, instant
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        switch try container.decode(Kind.self, forKey: .kind) {
        case .floatingDate:
            self = .floatingDate(date: try container.decode(String.self, forKey: .date))
        case .floatingDateTime:
            self = .floatingDateTime(
                date: try container.decode(String.self, forKey: .date),
                time: try container.decode(String.self, forKey: .time)
            )
        case .instant:
            self = .instant(try container.decode(String.self, forKey: .instant))
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .floatingDate(let date):
            try container.encode(Kind.floatingDate, forKey: .kind)
            try container.encode(date, forKey: .date)
        case .floatingDateTime(let date, let time):
            try container.encode(Kind.floatingDateTime, forKey: .kind)
            try container.encode(date, forKey: .date)
            try container.encode(time, forKey: .time)
        case .instant(let instant):
            try container.encode(Kind.instant, forKey: .kind)
            try container.encode(instant, forKey: .instant)
        }
    }
}
