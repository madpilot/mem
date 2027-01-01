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

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            CheckCircle(priority: task.priority, isCompleted: task.isCompleted) {
                model.toggle(task)
            }
            .labelStyle(.iconOnly)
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
        .onTapGesture { model.editing = AppModel.EditingTask(id: task.id) }
        .swipeActions(edge: .leading) {
            Button(task.isCompleted ? "Not Done" : "Done", systemImage: "checkmark") {
                model.toggle(task)
            }
            .labelStyle(.iconOnly)
            .tint(Theme.today)
        }
        .swipeActions(edge: .trailing) {
            Button("Delete", systemImage: "trash", role: .destructive) { model.delete(task) }
                .labelStyle(.iconOnly)
                .tint(.red)
            Button("Schedule", systemImage: "calendar") { scheduling = true }
                .labelStyle(.iconOnly)
                .tint(.purple)
        }
        .sheet(isPresented: $scheduling) {
            ScheduleSheet(title: "Do Date", date: task.doDate) { date in
                model.edit(task.id, .doDate(date))
            }
        }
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
