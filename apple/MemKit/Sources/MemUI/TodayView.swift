import MemKit
import SwiftUI

struct TodayView: View {
    @Environment(AppModel.self) private var model
    @State private var rescheduling = false

    var body: some View {
        // A sub-task nests beneath its parent in either section, so it's never listed twice.
        let parents = Set(model.today.map(\.id))
        let deadlines = model.nested(
            model.today.filter(\.deadlineDue).map(\.task), parents: parents)
        let overdue = model.nested(
            model.today.filter { $0.overdue && !$0.deadlineDue }.map(\.task), parents: parents)
        let due = model.nested(
            model.today.filter { !$0.overdue && !$0.deadlineDue }.map(\.task), parents: parents)
        let today = Today.localDate(of: Date(), in: .current)
        let subtitle = subtitle(count: deadlines.count + overdue.count + due.count)
        TaskList {
            PageTitle(title: "Today", subtitle: subtitle)
            if !deadlines.isEmpty {
                Section {
                    NestedTaskRows(rows: deadlines, showsCategory: true)
                } header: {
                    DayHeader(text: "Deadlines")
                }
            }
            if !overdue.isEmpty {
                Section {
                    NestedTaskRows(rows: overdue, showsCategory: true)
                } header: {
                    HStack {
                        DayHeader(text: "Overdue")
                        Spacer()
                        Button("Reschedule") { rescheduling = true }
                            .font(.subheadline)
                            .buttonStyle(.borderless)
                            .tint(Theme.accent)
                    }
                }
            }
            Section {
                NestedTaskRows(rows: due, showsCategory: true, hidesDoDate: true)
                AddTaskRow(preset: AddPreset(day: today))
            } header: {
                DayHeader(text: DayText.header(today))
            }
        }
        .taskListStyle()
        .overlay {
            if model.today.isEmpty {
                ContentUnavailableView(
                    "Nothing for today", systemImage: "sun.max",
                    description: Text("Tasks due or scheduled for today show up here."))
            }
        }
        .refreshable { await model.sync() }
        .sheet(isPresented: $rescheduling) {
            // No current date to show: the overdue tasks each have their own.
            ScheduleSheet(title: "Do Date", date: nil) { date in
                if let date { model.rescheduleOverdue(to: date) }
            }
        }
        .selectionMode(taskIds: (deadlines + overdue + due).map(\.id))
        .pageTitle("Today", subtitle: subtitle)
    }
}

extension TodayView {
    /// Names the active focus profile, so a shorter list isn't a mystery.
    fileprivate func subtitle(count: Int) -> String {
        let tasks = TaskCount.describe(count)
        guard let profile = model.focus.profile else { return tasks }
        return "\(tasks) · \(profile.name) profile on"
    }
}

struct DayHeader: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.subheadline.weight(.semibold))
            // A colour, not a hierarchical style: an iPad list header turns .primary grey, but
            // a Mac one leaves it black.
            .foregroundStyle(Color.secondary)
    }
}

enum TaskCount {
    static func describe(_ count: Int) -> String {
        count == 1 ? "1 task" : "\(count) tasks"
    }
}

#if DEBUG
    #Preview {
        NavigationStack { TodayView() }
            .environment(AppModel.demo())
    }
#endif
