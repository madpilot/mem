import MemKit
import SwiftUI

/// A task to open, by ID, so the view reads its latest state from the store.
struct WatchTaskRef: Hashable {
    let id: String
}

/// A task's dates, notes, sub-tasks and reminders, with Complete, Snooze and Reschedule.
struct WatchTaskDetail: View {
    @Environment(WatchModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let ref: WatchTaskRef

    var body: some View {
        // Read again whenever the model reloads, so a tick or a sync shows straight away.
        let _ = model.revision
        if let task = model.task(id: ref.id) {
            content(task)
        } else {
            ContentUnavailableView("Task deleted", systemImage: "trash")
        }
    }

    private func content(_ task: TaskItem) -> some View {
        let subTasks = model.subTasks(of: task.id)
        let alarms = model.alarms(forTask: task.id)
        return List {
            Section {
                // One card: the title leads, and the category and dates sit beneath it as a
                // subtitle rather than rows of their own.
                VStack(alignment: .leading, spacing: 3) {
                    Text(task.title)
                        .font(.headline)
                    if let subtitle = subtitle(task) {
                        Text(subtitle)
                            .foregroundStyle(.secondary)
                    }
                    if let deadline = task.deadline {
                        Text("\(Image(systemName: "flag")) \(TaskDateText.describe(deadline))")
                            .foregroundStyle(.red.opacity(0.85))
                    }
                }
                .font(.footnote)
                if let notes = task.notes, !notes.isEmpty {
                    Text(notes)
                        .font(.footnote)
                }
            }
            if !subTasks.isEmpty {
                Section("Sub-tasks") {
                    ForEach(subTasks) { subTask in
                        Button {
                            if subTask.isCompleted {
                                model.reopen(subTask)
                            } else {
                                model.complete(subTask)
                            }
                        } label: {
                            Label(
                                subTask.title,
                                systemImage: subTask.isCompleted
                                    ? "checkmark.circle.fill" : "circle"
                            )
                            .strikethrough(subTask.isCompleted)
                        }
                        .accessibilityLabel(
                            subTask.isCompleted
                                ? "Reopen \(subTask.title)" : "Mark \(subTask.title) as done")
                    }
                }
            }
            if !alarms.isEmpty {
                Section("Reminders") {
                    ForEach(alarms) { alarm in
                        Label(
                            AlarmText.describe(alarm.trigger),
                            systemImage: alarm.isPriority ? "alarm" : "bell")
                    }
                }
            }
            Section {
                if task.isCompleted {
                    Button("Reopen", systemImage: "arrow.uturn.backward") {
                        model.reopen(task)
                    }
                } else {
                    Button("Complete", systemImage: "checkmark.circle") {
                        model.complete(task)
                        dismiss()
                    }
                    .tint(WatchPriority.accent)
                }
                if alarms.contains(where: \.isTimed) {
                    NavigationLink {
                        WatchSnoozeView(task: task)
                    } label: {
                        Label("Snooze", systemImage: "zzz")
                    }
                }
                NavigationLink {
                    WatchRescheduleView(task: task)
                } label: {
                    Label("Reschedule", systemImage: "calendar.badge.clock")
                }
            }
        }
        .navigationTitle("Task")
    }
}

extension WatchTaskDetail {
    /// "# Reports · Today": the category and do date on one line, either alone if it lacks the
    /// other.
    fileprivate func subtitle(_ task: TaskItem) -> String? {
        var parts: [String] = []
        if let category = task.categoryId.flatMap({ model.categoryNames[$0] }) {
            parts.append("# \(category)")
        }
        if let doDate = task.doDate {
            parts.append(TaskDateText.describe(doDate))
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

extension AlarmItem {
    /// Whether a snooze applies: location alarms fire on arrival, not at a time.
    fileprivate var isTimed: Bool {
        if case .location = trigger {
            return false
        }
        return true
    }
}

struct WatchSnoozeView: View {
    @Environment(WatchModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let task: TaskItem

    var body: some View {
        List {
            option(.fiveMinutes, "5 minutes")
            option(.fifteenMinutes, "15 minutes")
            option(.oneHour, "1 hour")
            option(.tomorrowMorning, "Tomorrow morning")
        }
        .navigationTitle("Snooze")
    }

    private func option(_ option: SnoozeOption, _ name: String) -> some View {
        Button(name) {
            _ = model.snooze(task, option)
            dismiss()
        }
    }
}

struct WatchRescheduleView: View {
    @Environment(WatchModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let task: TaskItem
    @State private var picked = Date()

    var body: some View {
        List {
            quick(.today, "Today")
            quick(.tomorrow, "Tomorrow")
            quick(.nextWeek, "Next week")
            Section {
                DatePicker("Date", selection: $picked, displayedComponents: .date)
                Button("Move to \(picked.formatted(.dateTime.day().month(.abbreviated)))") {
                    pick(.floatingDate(date: Today.localDate(of: picked, in: .current)))
                }
            }
            if task.doDate != nil {
                Button("No date", role: .destructive) {
                    pick(nil)
                }
            }
        }
        .navigationTitle("Reschedule")
    }

    private func quick(_ quick: QuickDate, _ name: String) -> some View {
        let day = quick.day(now: Date(), timeZone: .current)
        return Button {
            pick(.floatingDate(date: day))
        } label: {
            HStack {
                Text(name)
                Spacer()
                Text(DayText.date(day)?.formatted(.dateTime.weekday(.abbreviated)) ?? "")
                    .foregroundStyle(.secondary)
            }
        }
    }

    private func pick(_ date: TaskDate?) {
        model.reschedule(task, to: date)
        dismiss()
    }
}
