import MemKit
import SwiftUI

/// The task sheet. A sub-task opens on top of its parent's page, so Back returns there.
struct TaskDetailView: View {
    @Environment(AppModel.self) private var model
    let taskId: String

    var body: some View {
        // Clearing `editing` closes the sheet or the inspector, whichever is showing it.
        NavigationStack {
            TaskDetailPage(taskId: taskId, close: { model.editing = nil })
                .navigationDestination(for: TaskLink.self) { link in
                    TaskDetailPage(
                        taskId: link.id, isPushed: true, isOverParent: link.isFromParent,
                        close: { model.editing = nil })
                }
        }
        .tint(Theme.accent)
    }
}

struct TaskLink: Hashable {
    var id: String
    /// Opened from its parent's Sub-tasks card, so the parent's page is the one below.
    var isFromParent = false
}

/// Every field of one task, editable, with its reminders and sub-tasks.
private struct TaskDetailPage: View {
    @Environment(AppModel.self) private var model
    /// Pops a pushed page.
    @Environment(\.dismiss) private var dismiss
    @Environment(\.isInInspector) private var isInInspector
    let taskId: String
    var isPushed = false
    var isOverParent = false
    let close: () -> Void
    @State private var title = ""
    @State private var notes = ""
    @State private var picking: DateField?
    @State private var addingReminder = false
    @State private var addingLocation = false
    @State private var confirmingDelete = false
    @State private var askingAboutSubTasks = false
    @State private var showsSubTasks = true
    @State private var addingSubTask = false

    enum DateField: String, Identifiable {
        case doDate = "Do Date"
        case deadline = "Deadline"

        var id: String { rawValue }
    }

    var body: some View {
        Group {
            if let task = model.task(id: taskId) {
                content(task)
            } else {
                ContentUnavailableView("Task deleted", systemImage: "trash")
            }
        }
        .background(Color.groupedBackground)
        .toolbar {
            // In an inspector the leading edge is above the list, not the task.
            ToolbarItem(placement: isInInspector ? .primaryAction : .cancellationAction) {
                Button("Close", systemImage: "xmark", action: close)
            }
            ToolbarItem(placement: .primaryAction) {
                Menu("More", systemImage: "ellipsis") {
                    Button("Delete Task", systemImage: "trash", role: .destructive) {
                        confirmingDelete = true
                    }
                }
            }
        }
        .inlineNavigationTitle()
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
                if isPushed {
                    dismiss()
                } else {
                    close()
                }
            }
        }
    }

    private func content(_ task: TaskItem) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                card(task)
                // Sub-tasks nest one level only.
                if !task.isSubTask {
                    subTasks(task)
                }
            }
            .padding(.horizontal)
            .padding(.top, 4)
            .padding(.bottom, 24)
        }
        .subTaskCompletion(task, isPresented: $askingAboutSubTasks)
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
            ReminderSheet(hasDoDate: task.doDate != nil, hasDeadline: task.deadline != nil) {
                trigger, isPriority in
                model.addAlarm(to: taskId, trigger: trigger, isPriority: isPriority)
            }
        }
        .sheet(isPresented: $addingLocation) {
            LocationSheet { model.addAlarm(to: taskId, trigger: $0, isPriority: false) }
        }
    }

    private func card(_ task: TaskItem) -> some View {
        let alarms = model.alarms(forTask: taskId)
        return VStack(alignment: .leading, spacing: 0) {
            if let parent = task.parentTaskId.flatMap({ model.task(id: $0) }) {
                parentCrumb(parent)
                    .padding(.top, 12)
                    // Lines up with the title, past the checkbox and its spacing.
                    .padding(.leading, 36)
            }
            HStack(alignment: .firstTextBaseline, spacing: 14) {
                CheckCircle(priority: task.priority, isCompleted: task.isCompleted) {
                    if model.asksAboutSubTasks(task) {
                        askingAboutSubTasks = true
                    } else {
                        model.toggle(task)
                    }
                }
                .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 8 }
                TextField("Task name", text: $title, axis: .vertical)
                    .font(.title2.weight(.semibold))
                    .onSubmit(saveText)
            }
            .padding(.top, task.isSubTask ? 4 : 12)
            .padding(.bottom, 12)
            DetailRow(icon: "text.alignleft") {
                TextField("Description", text: $notes, axis: .vertical)
                    .lineLimit(1...8)
            }
            RowDivider()
            categoryMenu(task) {
                DetailRow(icon: categoryIcon(task)) { Text(categoryName(task)) }
            }
            RowDivider()
            dateRow(.doDate, task.doDate, icon: "calendar")
            if let deadline = task.deadline {
                RowDivider()
                dateRow(.deadline, deadline, icon: "flag.checkered")
            }
            RowDivider()
            priorityRow(task)
            ForEach(alarms) { alarm in
                RowDivider()
                reminderRow(alarm, state: AlarmSchedule.state(of: alarm, for: task))
            }
            chips(task, hasReminders: !alarms.isEmpty)
                .padding(.vertical, 14)
        }
        .padding(.horizontal, 18)
        .padding(.top, 6)
        .background(Color.cardBackground, in: .rect(cornerRadius: 26))
        .clipShape(.rect(cornerRadius: 26))
    }

    /// The parent's title above a sub-task's, leading back to it. From the parent's own page it
    /// goes back rather than pushing the parent a second time.
    @ViewBuilder
    private func parentCrumb(_ parent: TaskItem) -> some View {
        let label = HStack(spacing: 3) {
            Text(parent.title).lineLimit(1)
            Image(systemName: "chevron.right").font(.caption2.weight(.semibold))
        }
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .contentShape(.rect)
        Group {
            if isOverParent {
                Button(action: { dismiss() }) { label }
            } else {
                NavigationLink(value: TaskLink(id: parent.id)) { label }
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Sub-task of \(parent.title)")
        .accessibilityHint("Opens \(parent.title)")
    }

    private func subTasks(_ task: TaskItem) -> some View {
        let children = model.subTasks(of: task.id)
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Button {
                    withAnimation { showsSubTasks.toggle() }
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "chevron.down")
                            .font(.footnote.weight(.semibold))
                            .rotationEffect(.degrees(showsSubTasks ? 0 : -90))
                        Text("Sub-tasks").font(.headline)
                        if !children.isEmpty {
                            Text("\(children.filter(\.isCompleted).count)/\(children.count)")
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                .buttonStyle(.plain)
                Spacer()
                Button("Add Sub-task", systemImage: "plus") {
                    showsSubTasks = true
                    addingSubTask = true
                }
                .labelStyle(.iconOnly)
                .font(.body.weight(.semibold))
            }
            .padding(.horizontal, 4)
            if showsSubTasks, !children.isEmpty {
                VStack(spacing: 0) {
                    ForEach(children) { child in
                        if child.id != children.first?.id {
                            RowDivider()
                        }
                        subTaskRow(child)
                    }
                }
                .padding(.horizontal, 18)
                .background(Color.cardBackground, in: .rect(cornerRadius: 26))
            }
        }
        .sheet(isPresented: $addingSubTask) {
            AddTaskView(parentId: task.id)
        }
    }

    private func subTaskRow(_ child: TaskItem) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 14) {
            CheckCircle(priority: child.priority, isCompleted: child.isCompleted) {
                model.toggle(child)
            }
            .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 6 }
            NavigationLink(value: TaskLink(id: child.id, isFromParent: true)) {
                HStack {
                    Text(child.title)
                        .strikethrough(child.isCompleted)
                        .foregroundStyle(child.isCompleted ? .secondary : .primary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.tertiary)
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
        }
        .padding(.vertical, 13)
        .contextMenu {
            Button("Delete Sub-task", systemImage: "trash", role: .destructive) {
                model.delete(child)
            }
        }
    }

    /// Actions for what the rows above don't show yet.
    private func chips(_ task: TaskItem, hasReminders: Bool) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: 10) {
                categoryMenu(task) {
                    Chip(title: "Move To…", icon: "arrow.right.circle")
                }
                Button {
                    addingReminder = true
                } label: {
                    Chip(title: hasReminders ? "Add Reminder" : "Reminders", icon: "alarm")
                }
                Button {
                    addingLocation = true
                } label: {
                    Chip(title: "Location", icon: "mappin.and.ellipse")
                }
                if task.deadline == nil {
                    Button {
                        picking = .deadline
                    } label: {
                        Chip(title: "Deadline", icon: "flag.checkered")
                    }
                }
            }
            .buttonStyle(.plain)
        }
        .scrollIndicators(.hidden)
        // Scrolls under the card's padding, so chips clip at its rounded edge, not inside it.
        .contentMargins(.horizontal, 18, for: .scrollContent)
        .padding(.horizontal, -18)
    }

    private func categoryMenu(
        _ task: TaskItem, @ViewBuilder label: () -> some View
    ) -> some View {
        Menu {
            CategoryPicker(selection: task.categoryId) { model.edit(taskId, .category($0)) }
        } label: {
            label()
        }
        .buttonStyle(.plain)
    }

    private func categoryName(_ task: TaskItem) -> String {
        task.categoryId.flatMap { model.categories[$0] }?.name ?? "Inbox"
    }

    private func categoryIcon(_ task: TaskItem) -> String {
        task.categoryId.flatMap { model.categories[$0] }?.isInbox == false ? "number" : "tray"
    }

    private func dateRow(_ field: DateField, _ date: TaskDate?, icon: String) -> some View {
        Button {
            picking = field
        } label: {
            DetailRow(icon: icon, iconColor: date.map { TaskDateText.tone($0).color }) {
                if let date {
                    Text(TaskDateText.describe(date))
                } else {
                    Text("Date").foregroundStyle(.secondary)
                }
            }
        }
        .buttonStyle(.plain)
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
            DetailRow(icon: "flag.fill", iconColor: Priority.color(task.priority)) {
                Text("Priority \(task.priority)")
            }
        }
        .buttonStyle(.plain)
    }

    private func reminderRow(_ alarm: AlarmItem, state: AlarmSchedule.State) -> some View {
        DetailRow(icon: Self.icon(alarm)) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(model.describe(alarm.trigger))
                        .foregroundStyle(state == .active ? Color.primary : Color.secondary)
                    if let reason = Self.inactiveReason(state) {
                        Text(reason)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                if alarm.isPriority {
                    Text("Priority")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button("Delete Reminder", systemImage: "xmark") {
                    model.deleteAlarm(alarm)
                }
                .labelStyle(.iconOnly)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.secondary)
            }
        }
    }

    /// Why a reminder won't go off, or `nil` when it will.
    private static func inactiveReason(_ state: AlarmSchedule.State) -> String? {
        switch state {
        case .active:
            nil
        case .taskCompleted:
            "Off while the task is done"
        case .anchorMissing(.doDate):
            "Off until the task has a do date"
        case .anchorMissing(.deadline):
            "Off until the task has a deadline"
        }
    }

    private static func icon(_ alarm: AlarmItem) -> String {
        if case .location = alarm.trigger {
            return "mappin.and.ellipse"
        }
        return alarm.isPriority ? "alarm.waves.left.and.right" : "alarm"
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

/// One field of the card: an icon in the checkbox's column, then its value.
private struct DetailRow<Content: View>: View {
    let icon: String
    var iconColor: Color?
    @ViewBuilder let content: Content

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: icon)
                .font(.title3)
                .foregroundStyle(iconColor ?? .secondary)
                .frame(width: 24)
            content
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .font(.body)
        .padding(.vertical, 13)
        .contentShape(.rect)
    }
}

private struct RowDivider: View {
    var body: some View {
        Divider().padding(.leading, 38)
    }
}

private struct Chip: View {
    let title: String
    let icon: String

    var body: some View {
        Label(title, systemImage: icon)
            .font(.subheadline.weight(.medium))
            .foregroundStyle(.secondary)
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .overlay(Capsule().strokeBorder(Color.separatorLine))
            .contentShape(.capsule)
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
