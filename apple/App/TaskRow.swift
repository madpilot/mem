import MemKit
import SwiftUI

struct TaskRow: View {
    @Environment(AppModel.self) private var model
    let task: TaskItem
    /// Shown on the right, where the list isn't already one category's.
    var category: CategoryItem? = nil
    var showsNotes = false
    /// Leaves out the do date where a section header already names the day.
    var hidesDoDate = false
    @State private var scheduling = false
    @State private var choosingDeadline = false

    var body: some View {
        let selecting = model.selection != nil
        let isSelected = model.selection?.contains(task.id) ?? false
        HStack(alignment: .top, spacing: 12) {
            if selecting {
                SelectCircle(isSelected: isSelected)
            } else {
                CheckCircle(priority: task.priority, isCompleted: task.isCompleted) {
                    model.toggle(task)
                }
                .labelStyle(.iconOnly)
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(task.title)
                    .strikethrough(task.isCompleted)
                    .foregroundStyle(task.isCompleted ? .secondary : .primary)
                if showsNotes, let notes = task.notes, !notes.isEmpty {
                    Text(notes)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                details
            }
        }
        .padding(.vertical, 4)
        .contentShape(.rect)
        .onTapGesture {
            if selecting {
                model.toggleSelected(task.id)
            } else {
                model.editing = AppModel.EditingTask(id: task.id)
            }
        }
        .listRowBackground(isSelected ? Color(.systemGray5) : nil)
        .swipeActions(edge: .leading) {
            if !selecting {
                Button(task.isCompleted ? "Not Done" : "Done", systemImage: "checkmark") {
                    model.toggle(task)
                }
                .labelStyle(.iconOnly)
                .tint(Theme.today)
            }
        }
        .swipeActions(edge: .trailing) {
            if !selecting {
                Button("Delete", systemImage: "trash", role: .destructive) { model.delete(task) }
                    .labelStyle(.iconOnly)
                    .tint(.red)
                Button("Schedule", systemImage: "calendar") { scheduling = true }
                    .labelStyle(.iconOnly)
                    .tint(.purple)
            }
        }
        .contextMenu {
            if !selecting {
                menu
            }
        }
        .sheet(isPresented: $scheduling) {
            ScheduleSheet(title: "Do Date", date: task.doDate) { date in
                model.edit(task.id, .doDate(date))
            }
        }
        .sheet(isPresented: $choosingDeadline) {
            ScheduleSheet(title: "Deadline", date: task.deadline) { date in
                model.edit(task.id, .deadline(date))
            }
        }
    }

    @ViewBuilder
    private var menu: some View {
        Button("Select Task", systemImage: "checkmark.circle") { model.startSelecting(task.id) }
        Divider()
        Button("Schedule", systemImage: "calendar") { scheduling = true }
        Menu("Move To…", systemImage: "arrow.right.circle") {
            CategoryPicker(selection: task.categoryId) { model.edit(task.id, .category($0)) }
        }
        Button("Deadline", systemImage: "flag.checkered") { choosingDeadline = true }
        Menu("Priority", systemImage: "flag") {
            PriorityPicker(selection: task.priority) { model.edit(task.id, .priority($0)) }
        }
        Divider()
        Button("Duplicate Task", systemImage: "plus.square.on.square") { model.duplicate(task) }
        Button("Delete Task", systemImage: "trash", role: .destructive) { model.delete(task) }
    }

    @ViewBuilder
    private var details: some View {
        let hasAlarm = model.alarmedTaskIds.contains(task.id)
        let doDate = hidesDoDate ? nil : task.doDate
        if doDate != nil || task.deadline != nil || hasAlarm || category != nil {
            HStack(spacing: 6) {
                if let doDate {
                    Label(TaskDateText.describe(doDate), systemImage: "calendar")
                        .foregroundStyle(TaskDateText.tone(doDate).color)
                }
                if let deadline = task.deadline {
                    Label(TaskDateText.describe(deadline), systemImage: "flag")
                        .foregroundStyle(TaskDateText.tone(deadline).color)
                }
                if hasAlarm {
                    Image(systemName: "alarm")
                        .accessibilityLabel("Has an alarm")
                }
                Spacer(minLength: 8)
                if let category {
                    CategoryLabel(category: category)
                }
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            .labelStyle(CompactLabelStyle())
        }
    }
}

/// The round checkbox, ringed and tinted in the task's priority colour.
struct CheckCircle: View {
    let priority: Int
    let isCompleted: Bool
    let action: () -> Void

    var body: some View {
        let color = Priority.color(priority)
        Button(action: action) {
            ZStack {
                Circle()
                    .fill(color.opacity(isCompleted ? 1 : 0.12))
                Circle()
                    .strokeBorder(color, lineWidth: priority < 4 ? 2 : 1.5)
                if isCompleted {
                    Image(systemName: "checkmark")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(.white)
                }
            }
            .frame(width: 22, height: 22)
            .padding(.top, 1)
            .contentShape(.rect.inset(by: -8))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(isCompleted ? "Mark as not done" : "Mark as done")
    }
}

/// The circle a row shows in selection mode, filled and ticked when the task is picked.
private struct SelectCircle: View {
    let isSelected: Bool

    var body: some View {
        ZStack {
            if isSelected {
                Circle().fill(Theme.accent)
                Image(systemName: "checkmark")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.white)
            } else {
                Circle().strokeBorder(.tertiary, lineWidth: 1.5)
            }
        }
        .frame(width: 22, height: 22)
        .padding(.top, 1)
        .accessibilityLabel(isSelected ? "Selected" : "Not selected")
    }
}

struct CategoryLabel: View {
    let category: CategoryItem

    var body: some View {
        HStack(spacing: 3) {
            Text(category.name)
            Image(systemName: category.isInbox ? "tray" : "number")
        }
        .lineLimit(1)
    }
}

/// An icon hugging its title, tighter than the system label.
struct CompactLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 3) {
            configuration.icon
            configuration.title
        }
    }
}
