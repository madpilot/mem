import AppIntents
import MemKit
import SwiftUI

/// A task, as Siri and Shortcuts show it.
public struct TaskEntity: AppEntity {
    public static let typeDisplayRepresentation: TypeDisplayRepresentation = "Task"
    public static let defaultQuery = TaskQuery()

    public let id: String
    public let title: String

    public var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(title)")
    }

    init(_ task: TaskItem) {
        id = task.id
        title = task.title
    }
}

/// Finds tasks by name among the open ones the active focus profile shows.
public struct TaskQuery: EntityStringQuery {
    @Dependency private var model: AppModel

    public init() {}

    public func entities(for identifiers: [String]) async throws -> [TaskEntity] {
        await model.allTasks.filter { identifiers.contains($0.id) }.map(TaskEntity.init)
    }

    public func entities(matching string: String) async throws -> [TaskEntity] {
        await model.search(string).prefix(10).map(TaskEntity.init)
    }

    public func suggestedEntities() async throws -> [TaskEntity] {
        await model.today.map { TaskEntity($0.task) }
    }
}

/// The snoozes a notification offers, for Siri to pick from.
public enum SnoozeDuration: String, AppEnum {
    case fiveMinutes, fifteenMinutes, oneHour, tomorrowMorning

    public static let typeDisplayRepresentation: TypeDisplayRepresentation = "Snooze"
    public static let caseDisplayRepresentations: [SnoozeDuration: DisplayRepresentation] = [
        .fiveMinutes: "5 minutes", .fifteenMinutes: "15 minutes", .oneHour: "1 hour",
        .tomorrowMorning: "tomorrow morning",
    ]

    var option: SnoozeOption {
        switch self {
        case .fiveMinutes: .fiveMinutes
        case .fifteenMinutes: .fifteenMinutes
        case .oneHour: .oneHour
        case .tomorrowMorning: .tomorrowMorning
        }
    }
}

public struct AddTaskIntent: AppIntent {
    public static let title: LocalizedStringResource = "Add Task"
    public static let description: IntentDescription? =
        "Adds a task, reading its date, priority and category from the text, as quick add does."

    @Parameter(title: "Task", requestValueDialog: "What's the task?")
    public var text: String

    @Dependency private var model: AppModel

    public init() {}

    public func perform() async throws -> some IntentResult & ProvidesDialog {
        let text = text
        let added = await model.whileAwake { () -> (String, String?)? in
            guard let added = model.add(text, confirms: false) else { return nil }
            return (model.task(id: added.taskId)?.title ?? text, added.categoryName)
        }
        guard let (title, category) = added else {
            return .result(dialog: "Sorry, that task couldn't be added.")
        }
        guard let category else { return .result(dialog: "Added “\(title)”.") }
        return .result(dialog: "Added “\(title)” to \(category).")
    }
}

public struct TodayIntent: AppIntent {
    public static let title: LocalizedStringResource = "What's on Today"
    public static let description: IntentDescription? =
        "Reads out what's left for Today, leaving out what the active focus profile hides."

    @Dependency private var model: AppModel

    public init() {}

    public func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let today = await model.whileAwake { model.today }
        return .result(dialog: "\(Today.spoken(today))", view: TodaySnippet(entries: today))
    }
}

public struct MarkTaskDoneIntent: AppIntent {
    public static let title: LocalizedStringResource = "Mark Task as Done"
    public static let description: IntentDescription? = "Completes a task chosen by name."

    @Parameter(title: "Task", requestValueDialog: "Which task?")
    public var task: TaskEntity

    @Dependency private var model: AppModel

    public init() {}

    public func perform() async throws -> some IntentResult & ProvidesDialog {
        let id = task.id
        let done = await model.whileAwake { () -> Bool in
            guard let task = model.task(id: id), !task.isCompleted else { return false }
            model.complete(task, includingSubTasks: false)
            return true
        }
        guard done else { return .result(dialog: "“\(task.title)” is already done.") }
        return .result(dialog: "Marked “\(task.title)” as done.")
    }
}

public struct SnoozeTaskIntent: AppIntent {
    public static let title: LocalizedStringResource = "Snooze Task"
    public static let description: IntentDescription? =
        "Snoozes the task's reminder that just went off, or else its next one."

    @Parameter(title: "Task", requestValueDialog: "Which task?")
    public var task: TaskEntity

    @Parameter(title: "For", default: .fifteenMinutes)
    public var duration: SnoozeDuration

    @Dependency private var model: AppModel

    public init() {}

    public func perform() async throws -> some IntentResult & ProvidesDialog {
        let id = task.id
        let option = duration.option
        let snoozed = await model.whileAwake { model.snooze(taskId: id, option: option) }
        guard snoozed else { return .result(dialog: "“\(task.title)” has no reminder to snooze.") }
        let until = option.until(now: Date(), timeZone: .current)
        return .result(
            dialog:
                "Snoozed “\(task.title)” until \(until.formatted(date: .omitted, time: .shortened))."
        )
    }
}

/// What Siri shows under its answer to "What's on today".
struct TodaySnippet: View {
    let entries: [TodayEntry]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(entries.prefix(5)) { entry in
                HStack(spacing: 10) {
                    Circle()
                        .strokeBorder(Priority.color(entry.task.priority), lineWidth: 1.5)
                        .frame(width: 16, height: 16)
                    Text(entry.task.title)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    if entry.overdue {
                        Text("Overdue").font(.caption).foregroundStyle(.red)
                    }
                }
            }
            if entries.count > 5 {
                Text("\(entries.count - 5) more")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .padding()
    }
}
