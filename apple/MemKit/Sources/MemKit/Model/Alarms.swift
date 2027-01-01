import CryptoKit
import Foundation

/// An alarm, read from its synced row.
public struct AlarmItem: Identifiable, Equatable, Sendable {
    /// What sets the alarm off.
    public enum Trigger: Equatable, Sendable {
        /// A set date and time.
        case at(TaskDate)
        /// Minutes from the task's do date or deadline. Negative means before.
        case relative(anchor: Anchor, offsetMinutes: Int)
        /// Arriving at or leaving a place. Only the iPhone fires these, from geofences.
        case location(placeId: String, onArrival: Bool)
    }

    public enum Anchor: String, Sendable {
        case doDate = "do"
        case deadline
    }

    public var id: String
    public var taskId: String
    public var trigger: Trigger
    /// Sounds through silent mode and Focus, once AlarmKit schedules it.
    public var isPriority: Bool
    public var snoozedUntil: Date?

    public init?(row: SyncedRow) {
        guard row.entity == .alarm, !row.isDeleted,
            let taskId = row.fields["taskId"]?.stringValue
        else { return nil }
        switch row.fields["kind"]?.stringValue {
        case "absolute":
            guard let at = row.fields["at"]?.decoded(as: TaskDate.self) else { return nil }
            trigger = .at(at)
        case "relative":
            guard let anchor = row.fields["anchor"]?.stringValue.flatMap(Anchor.init(rawValue:)),
                let offset = row.fields["offsetMinutes"]?.intValue
            else { return nil }
            trigger = .relative(anchor: anchor, offsetMinutes: offset)
        case "location":
            guard let placeId = row.fields["placeId"]?.stringValue,
                let trigger = row.fields["trigger"]?.stringValue
            else { return nil }
            self.trigger = .location(placeId: placeId, onArrival: trigger == "arrive")
        default:
            return nil
        }
        id = row.id
        self.taskId = taskId
        isPriority = row.fields["isPriority"]?.boolValue ?? false
        snoozedUntil = row.fields["snoozedUntil"]?.stringValue.flatMap(Instant.parse)
    }
}

/// An alarm's next firing, as a local notification.
public struct ScheduledAlarm: Identifiable, Equatable, Sendable {
    public var alarmId: String
    public var task: TaskItem
    public var fireDate: Date
    public var isPriority: Bool

    /// Changes when the fire date does, so a rescheduled alarm replaces its old request.
    public var id: String { "\(alarmId)@\(Int(fireDate.timeIntervalSince1970))" }
}

extension ScheduledAlarm {
    /// The ID AlarmKit knows this firing by. AlarmKit wants a UUID and keeps no data of its own
    /// to match on, so it's derived from `id`: the same firing always gets the same UUID, and a
    /// rescheduled one gets a new one.
    public var alarmKitId: UUID {
        var bytes = Array(SHA256.hash(data: Data(id.utf8)).prefix(16))
        // Marked as a name-based (version 5 style) UUID, so it can't pass for a random one.
        bytes[6] = (bytes[6] & 0x0F) | 0x50
        bytes[8] = (bytes[8] & 0x3F) | 0x80
        return UUID(
            uuid: (
                bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
                bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14],
                bytes[15]
            ))
    }
}

/// What to change in AlarmKit so it holds exactly the wanted priority alarms.
public struct AlarmKitPlan: Equatable, Sendable {
    public var cancel: Set<UUID>
    public var add: [ScheduledAlarm]

    public init(scheduled: Set<UUID>, wanted: [ScheduledAlarm]) {
        let wantedIds = Set(wanted.map(\.alarmKitId))
        cancel = scheduled.subtracting(wantedIds)
        add = wanted.filter { !scheduled.contains($0.alarmKitId) }
    }
}

/// Works out when each time-based alarm fires next.
public enum AlarmSchedule {
    /// iOS keeps at most 64 pending local notifications per app and drops the rest.
    public static let pendingLimit = 64

    /// The hour a relative alarm uses when its anchor has a date but no time.
    static let dateOnlyHour = 9

    /// The soonest `limit` alarms still to fire on open tasks, soonest first.
    public static func upcoming(
        alarms: [AlarmItem],
        tasks: [TaskItem],
        now: Date,
        timeZone: TimeZone,
        limit: Int = pendingLimit
    ) -> [ScheduledAlarm] {
        Array(
            firings(alarms: alarms, tasks: tasks, timeZone: timeZone)
                .filter { $0.fireDate > now }
                .prefix(limit))
    }

    /// The alarms on open tasks that came due after `start` and up to `end`, soonest first. Used
    /// to deliver alarms held back while a focus profile hid their task.
    public static func due(
        alarms: [AlarmItem],
        tasks: [TaskItem],
        after start: Date,
        through end: Date,
        timeZone: TimeZone
    ) -> [ScheduledAlarm] {
        firings(alarms: alarms, tasks: tasks, timeZone: timeZone)
            .filter { $0.fireDate > start && $0.fireDate <= end }
    }

    /// The alarm that "snooze" means for a task: one that went off in the last `recent` seconds,
    /// the latest first, or else the next one still to go off.
    public static func toSnooze(
        alarms: [AlarmItem],
        task: TaskItem,
        now: Date,
        timeZone: TimeZone,
        recent: TimeInterval = 12 * 60 * 60
    ) -> ScheduledAlarm? {
        let firings = firings(alarms: alarms, tasks: [task], timeZone: timeZone)
        let justFired = firings.last { $0.fireDate <= now && $0.fireDate > now - recent }
        return justFired ?? firings.first { $0.fireDate > now }
    }

    private static func firings(alarms: [AlarmItem], tasks: [TaskItem], timeZone: TimeZone)
        -> [ScheduledAlarm]
    {
        let open = Dictionary(
            uniqueKeysWithValues: tasks.filter { !$0.isCompleted }.map { ($0.id, $0) })
        return alarms.compactMap { alarm -> ScheduledAlarm? in
            guard let task = open[alarm.taskId],
                let due = dueDate(of: alarm, for: task, in: timeZone)
            else { return nil }
            // A snooze only ever delays an alarm; one left over from an earlier time is moot.
            let fireDate = max(due, alarm.snoozedUntil ?? due)
            return ScheduledAlarm(
                alarmId: alarm.id, task: task, fireDate: fireDate, isPriority: alarm.isPriority)
        }
        .sorted {
            $0.fireDate == $1.fireDate ? $0.alarmId < $1.alarmId : $0.fireDate < $1.fireDate
        }
    }

    /// Whether an alarm can go off. An alarm that can't is kept, not deleted, so it comes back
    /// when its task is reopened or its anchor is set again.
    public enum State: Equatable, Sendable {
        case active
        /// The task is done. Reopening it turns the alarm back on.
        case taskCompleted
        /// A relative alarm whose anchor date has been cleared. Setting it turns the alarm on.
        case anchorMissing(AlarmItem.Anchor)
    }

    public static func state(of alarm: AlarmItem, for task: TaskItem) -> State {
        if task.isCompleted {
            return .taskCompleted
        }
        if case .relative(let anchor, _) = alarm.trigger {
            let date = anchor == .doDate ? task.doDate : task.deadline
            if date == nil {
                return .anchorMissing(anchor)
            }
        }
        return .active
    }

    /// When an alarm is due before any snooze, or `nil` for location alarms and for relative
    /// alarms whose anchor isn't set.
    static func dueDate(of alarm: AlarmItem, for task: TaskItem, in timeZone: TimeZone) -> Date? {
        switch alarm.trigger {
        case .at(let date):
            return instant(of: date, in: timeZone)
        case .relative(let anchor, let offsetMinutes):
            let date = anchor == .doDate ? task.doDate : task.deadline
            return date.flatMap { instant(of: $0, in: timeZone) }?
                .addingTimeInterval(TimeInterval(offsetMinutes * 60))
        case .location:
            return nil
        }
    }

    static func instant(of date: TaskDate, in timeZone: TimeZone) -> Date? {
        switch date {
        case .instant(let instant):
            return Instant.parse(instant)
        case .floatingDate(let day):
            return wallClock(day, hour: dateOnlyHour, minute: 0, in: timeZone)
        case .floatingDateTime(let day, let time):
            let parts = time.split(separator: ":").compactMap { Int($0) }
            guard parts.count >= 2 else { return nil }
            return wallClock(day, hour: parts[0], minute: parts[1], in: timeZone)
        }
    }

    static func wallClock(_ day: String, hour: Int, minute: Int, in timeZone: TimeZone) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        return calendar.date(
            from: DateComponents(
                year: parts[0], month: parts[1], day: parts[2], hour: hour, minute: minute))
    }
}

/// The snooze choices a notification offers.
public enum SnoozeOption: String, CaseIterable, Sendable {
    case fiveMinutes
    case fifteenMinutes
    case oneHour
    case tomorrowMorning

    /// When an alarm snoozed at `now` fires again.
    public func until(now: Date, timeZone: TimeZone) -> Date {
        switch self {
        case .fiveMinutes:
            return now.addingTimeInterval(5 * 60)
        case .fifteenMinutes:
            return now.addingTimeInterval(15 * 60)
        case .oneHour:
            return now.addingTimeInterval(60 * 60)
        case .tomorrowMorning:
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = timeZone
            let tomorrow = calendar.date(byAdding: .day, value: 1, to: now) ?? now
            return calendar.date(
                bySettingHour: AlarmSchedule.dateOnlyHour, minute: 0, second: 0, of: tomorrow)
                ?? tomorrow
        }
    }
}

/// RFC 3339 instants as the server writes them, with or without fractional seconds.
public enum Instant {
    public static func parse(_ text: String) -> Date? {
        (try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(text, strategy: Date.ISO8601FormatStyle()))
    }

    public static func format(_ date: Date) -> String {
        date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    }
}
