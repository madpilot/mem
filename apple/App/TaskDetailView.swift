import MemKit
import SwiftUI

/// Every field of one task, editable, with its reminders.
struct TaskDetailView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let taskId: String
    @State private var title = ""
    @State private var notes = ""
    @State private var picking: DateField?
    @State private var addingReminder = false
    @State private var confirmingDelete = false

    enum DateField: String, Identifiable {
        case doDate = "Do Date"
        case deadline = "Deadline"

        var id: String { rawValue }
    }

    var body: some View {
        NavigationStack {
            Group {
                if let task = model.task(id: taskId) {
                    form(task)
                } else {
                    ContentUnavailableView("Task deleted", systemImage: "trash")
                }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
                ToolbarItem(placement: .primaryAction) {
                    Menu("More", systemImage: "ellipsis") {
                        Button("Delete Task", systemImage: "trash", role: .destructive) {
                            confirmingDelete = true
                        }
                    }
                }
            }
            .navigationBarTitleDisplayMode(.inline)
        }
        .tint(Theme.accent)
        .presentationDetents([.medium, .large])
        .onAppear {
            let task = model.task(id: taskId)
            title = task?.title ?? ""
            notes = task?.notes ?? ""
        }
        // Text is saved when the sheet closes, not per keystroke: each write is an operation
        // queued for the server.
        .onDisappear(perform: saveText)
        .confirmationDialog("Delete this task?", isPresented: $confirmingDelete) {
            Button("Delete Task", role: .destructive) {
                if let task = model.task(id: taskId) {
                    model.delete(task)
                }
                dismiss()
            }
        }
    }

    private func form(_ task: TaskItem) -> some View {
        List {
            Section {
                HStack(alignment: .top, spacing: 12) {
                    CheckCircle(priority: task.priority, isCompleted: task.isCompleted) {
                        model.toggle(task)
                    }
                    .padding(.top, 2)
                    TextField("Task name", text: $title, axis: .vertical)
                        .font(.title3.weight(.semibold))
                        .onSubmit(saveText)
                }
                TextField("Description", text: $notes, axis: .vertical)
                    .font(.subheadline)
                    .lineLimit(1...8)
            }
            Section {
                categoryRow(task)
                dateRow(.doDate, task.doDate, icon: "calendar")
                dateRow(.deadline, task.deadline, icon: "flag.checkered")
                priorityRow(task)
            }
            remindersSection(task)
        }
        .sheet(item: $picking) { field in
            ScheduleSheet(
                title: field.rawValue, date: field == .doDate ? task.doDate : task.deadline
            ) { date in
                switch field {
                case .doDate: model.edit(taskId, .doDate(date))
                case .deadline: model.edit(taskId, .deadline(date))
                }
            }
        }
        .sheet(isPresented: $addingReminder) {
            ReminderSheet(task: task) { trigger, isPriority in
                model.addAlarm(to: taskId, trigger: trigger, isPriority: isPriority)
            }
        }
    }

    private func categoryRow(_ task: TaskItem) -> some View {
        let category = task.categoryId.flatMap { model.categories[$0] }
        return Menu {
            Picker(
                "Category",
                selection: Binding(
                    get: { task.categoryId },
                    set: { id in if let id { model.edit(taskId, .category(id)) } })
            ) {
                ForEach(model.outline) { row in
                    Text(String(repeating: "   ", count: row.depth) + row.category.name)
                        .tag(Optional(row.category.id))
                }
            }
        } label: {
            DetailRow(
                title: "Category", icon: category?.isInbox == false ? "number" : "tray",
                value: category?.name ?? "Inbox", color: nil)
        }
    }

    private func dateRow(_ field: DateField, _ date: TaskDate?, icon: String) -> some View {
        Button {
            picking = field
        } label: {
            DetailRow(
                title: field.rawValue, icon: icon,
                value: date.map { TaskDateText.describe($0) } ?? "None",
                color: date.map { TaskDateText.tone($0).color })
        }
    }

    private func priorityRow(_ task: TaskItem) -> some View {
        Menu {
            Picker(
                "Priority",
                selection: Binding(
                    get: { task.priority }, set: { model.edit(taskId, .priority($0)) })
            ) {
                ForEach(1...4, id: \.self) { level in
                    Text("Priority \(level)").tag(level)
                }
            }
        } label: {
            DetailRow(
                title: "Priority", icon: "flag", value: Priority.name(task.priority),
                color: Priority.color(task.priority))
        }
    }

    private func remindersSection(_ task: TaskItem) -> some View {
        Section("Reminders") {
            ForEach(model.alarms(forTask: taskId)) { alarm in
                HStack {
                    Label(
                        AlarmText.describe(alarm.trigger),
                        systemImage: alarm.isPriority ? "alarm.waves.left.and.right" : "alarm")
                    Spacer()
                    if alarm.isPriority {
                        Text("Priority")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                .swipeActions {
                    Button("Delete", systemImage: "trash", role: .destructive) {
                        model.deleteAlarm(alarm)
                    }
                }
            }
            Button {
                addingReminder = true
            } label: {
                Label("Add Reminder", systemImage: "plus")
            }
        }
    }

    private func saveText() {
        guard let task = model.task(id: taskId) else { return }
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        // An empty title would be refused by the server, so it keeps the old one.
        if !trimmed.isEmpty, trimmed != task.title {
            model.edit(taskId, .title(trimmed))
        }
        if notes != (task.notes ?? "") {
            model.edit(taskId, .notes(notes))
        }
    }
}

private struct DetailRow: View {
    let title: String
    let icon: String
    let value: String
    let color: Color?

    var body: some View {
        HStack {
            Label(title, systemImage: icon)
                .foregroundStyle(.primary)
            Spacer()
            Text(value)
                .foregroundStyle(color ?? .secondary)
        }
    }
}

enum AlarmText {
    static func describe(_ trigger: AlarmItem.Trigger) -> String {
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

    static func duration(_ minutes: Int) -> String {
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
