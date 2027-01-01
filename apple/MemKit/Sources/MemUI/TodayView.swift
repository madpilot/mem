import MemKit
import SwiftUI

struct TodayView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        // A sub-task nests beneath its parent in either section, so it's never listed twice.
        let parents = Set(model.today.map(\.id))
        let overdue = model.nested(model.today.filter(\.overdue).map(\.task), parents: parents)
        let due = model.nested(model.today.filter { !$0.overdue }.map(\.task), parents: parents)
        let today = Today.localDate(of: Date(), in: .current)
        List {
            if !overdue.isEmpty {
                Section {
                    NestedTaskRows(rows: overdue, showsCategory: true)
                } header: {
                    DayHeader(text: "Overdue")
                }
            }
            Section {
                NestedTaskRows(rows: due, showsCategory: true, hidesDoDate: true)
                AddTaskRow(preset: AddPreset(day: today))
            } header: {
                DayHeader(text: DayText.header(today))
            }
        }
        .listStyle(.plain)
        .overlay {
            if model.today.isEmpty {
                ContentUnavailableView(
                    "Nothing for today", systemImage: "sun.max",
                    description: Text("Tasks due or scheduled for today show up here."))
            }
        }
        .refreshable { await model.sync() }
        .selectionMode(taskIds: (overdue + due).map(\.id))
        .navigationTitle("Today")
        .navigationSubtitle(TaskCount.describe(overdue.count + due.count))
    }
}

struct DayHeader: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.primary)
    }
}

enum TaskCount {
    static func describe(_ count: Int) -> String {
        count == 1 ? "1 task" : "\(count) tasks"
    }
}

#Preview {
    NavigationStack { TodayView() }
        .environment(AppModel.demo())
}
