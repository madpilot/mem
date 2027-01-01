import Foundation

/// The writes the apps make. Each is a field write on the store, queued for the next sync.
extension MemStore {
    public func categories() throws -> [CategoryItem] {
        try rows(.category).compactMap(CategoryItem.init(row:))
    }

    public func tasks() throws -> [TaskItem] {
        try rows(.task).compactMap(TaskItem.init(row:))
    }

    public func today(now: Date = Date(), timeZone: TimeZone = .current, focus: Focus = .none)
        throws -> [TodayEntry]
    {
        Today.entries(
            tasks: try tasks().filter(focus.shows), categories: try categories(), now: now,
            timeZone: timeZone)
    }

    /// Moves the do date of every task the focus shows that is late against its do date to
    /// `date`, and returns how many moved. Tasks whose deadline is today or earlier are left
    /// alone: moving their do date would hide a deadline that can't move with it.
    @discardableResult
    public func rescheduleOverdue(
        to date: TaskDate, now: Date = Date(), timeZone: TimeZone = .current, focus: Focus = .none
    ) throws -> Int {
        let late = try today(now: now, timeZone: timeZone, focus: focus).filter {
            $0.overdue && !$0.deadlineDue
        }
        for entry in late {
            try edit(taskId: entry.id, .doDate(date))
        }
        return late.count
    }

    public func alarms() throws -> [AlarmItem] {
        try rows(.alarm).compactMap(AlarmItem.init(row:))
    }

    /// The alarms to schedule as local notifications, soonest first. Alarms on tasks the focus
    /// hides are held back.
    public func upcomingAlarms(
        now: Date = Date(), timeZone: TimeZone = .current, focus: Focus = .none
    ) throws -> [ScheduledAlarm] {
        AlarmSchedule.upcoming(
            alarms: try alarms(), tasks: try tasks().filter(focus.shows), now: now,
            timeZone: timeZone)
    }

    /// Snoozes the task's alarm that just went off, or else its next one. Returns `false` when it
    /// has no time-based alarm to snooze.
    @discardableResult
    public func snooze(
        taskId: String, until date: Date, now: Date = Date(), timeZone: TimeZone = .current
    ) throws -> Bool {
        guard let task = try tasks().first(where: { $0.id == taskId }),
            let alarm = AlarmSchedule.toSnooze(
                alarms: try alarms(), task: task, now: now, timeZone: timeZone)
        else { return false }
        try snooze(alarmId: alarm.alarmId, until: date)
        return true
    }

    /// Snoozes an alarm on every device: the snooze syncs, and each reschedules to match.
    public func snooze(alarmId: String, until date: Date) throws {
        try write(.alarm, id: alarmId, fields: ["snoozedUntil": .string(Instant.format(date))])
    }

    /// The open tasks filed directly in a category, in priority then position order.
    public func openTasks(inCategory categoryId: String) throws -> [TaskItem] {
        try tasks()
            .filter { $0.categoryId == categoryId && !$0.isCompleted }
            .sorted(by: Today.ordering(categoryRank: [:]))
    }

    /// Adds a task the parser has already read, with an optional description. Returns its ID.
    @discardableResult
    public func addTask(
        _ draft: TaskDraft, notes: String? = nil, id: String = UUID().uuidString.lowercased()
    ) throws -> String {
        var fields: [String: JSONValue] = [
            "title": .string(draft.title),
            "priority": .number(Double(draft.priority)),
            "doDate": try draft.doDate.map(JSONValue.init(encoding:)) ?? .null,
            "deadline": try draft.deadline.map(JSONValue.init(encoding:)) ?? .null,
        ]
        // Without a match the server files it in the Inbox. Naming the Inbox here shows it there
        // straight away, before the first sync.
        let inboxId = try categories().first(where: \.isInbox)?.id
        if let categoryId = draft.categoryId ?? inboxId {
            fields["categoryId"] = .string(categoryId)
        }
        if let notes, !notes.isEmpty {
            fields["notes"] = .string(notes)
        }
        try write(.task, id: id, fields: fields)
        return id
    }

    /// Adds a task as raw text for the server to parse, where the parser can't run. The category
    /// and do date stand unless the text names its own, such as `#work` or `tomorrow`.
    @discardableResult
    public func addUnparsedTask(
        _ text: String,
        enteredAt: Date,
        timeZone: TimeZone,
        categoryId: String? = nil,
        doDate: TaskDate? = nil,
        id: String = UUID().uuidString.lowercased()
    ) throws -> String {
        var fields: [String: JSONValue] = [
            "rawInput": .string(text),
            "inputAt": .string(
                enteredAt.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))),
            "inputTz": .string(timeZone.identifier),
            "needsParse": .bool(true),
        ]
        if let categoryId {
            fields["categoryId"] = .string(categoryId)
        }
        if let doDate {
            fields["doDate"] = try JSONValue(encoding: doDate)
        }
        try write(.task, id: id, fields: fields)
        return id
    }

    public func complete(taskId: String, at date: Date = Date()) throws {
        try write(
            .task,
            id: taskId,
            fields: [
                "completedAt": .string(
                    date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ]
        )
    }

    public func reopen(taskId: String) throws {
        try write(.task, id: taskId, fields: ["completedAt": .null])
    }

    public func delete(_ entity: Entity, id: String, at date: Date = Date()) throws {
        try write(
            entity,
            id: id,
            fields: [
                "deletedAt": .string(
                    date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ]
        )
    }
}
