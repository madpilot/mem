import MemKit
import SwiftUI

struct TaskRow: View {
    @Environment(AppModel.self) private var model
    let task: TaskItem
    var category: String? = nil
    var overdue = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Button {
                model.toggle(task)
            } label: {
                Image(systemName: task.isCompleted ? "checkmark.circle.fill" : "circle")
                    .font(.title3)
                    .foregroundStyle(Priority.color(task.priority))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(task.isCompleted ? "Mark as not done" : "Mark as done")

            VStack(alignment: .leading, spacing: 2) {
                Text(task.title)
                    .strikethrough(task.isCompleted)
                    .foregroundStyle(task.isCompleted ? .secondary : .primary)
                HStack(spacing: 8) {
                    if let category {
                        Label(category, systemImage: "folder")
                    }
                    if let deadline = task.deadline {
                        Label(TaskDateText.describe(deadline), systemImage: "flag")
                            .foregroundStyle(overdue ? .red : .secondary)
                    } else if overdue {
                        Text("Overdue").foregroundStyle(.red)
                    }
                }
                .font(.caption)
                .foregroundStyle(.secondary)
                .labelStyle(.titleAndIcon)
            }
        }
        .swipeActions {
            Button("Delete", systemImage: "trash", role: .destructive) { model.delete(task) }
        }
    }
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

enum TaskDateText {
    static func describe(_ date: TaskDate) -> String {
        switch date {
        case .floatingDate(let day):
            return day
        case .floatingDateTime(let day, let time):
            return "\(day) \(time)"
        case .instant(let instant):
            let parsed =
                (try? Date(
                    instant, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
                ?? (try? Date(instant, strategy: Date.ISO8601FormatStyle()))
            return parsed?.formatted(date: .abbreviated, time: .shortened) ?? instant
        }
    }
}
