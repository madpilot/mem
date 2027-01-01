import MemKit
import SwiftUI

struct TodayView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let categories = model.categories
        let overdue = model.today.filter(\.overdue)
        let due = model.today.filter { !$0.overdue }
        List {
            if !overdue.isEmpty {
                Section {
                    ForEach(overdue) { entry in
                        TaskRow(
                            task: entry.task,
                            category: entry.task.categoryId.flatMap { categories[$0] })
                    }
                    .onMove(perform: model.mover(for: overdue.map(\.task)))
                } header: {
                    DayHeader(text: "Overdue")
                }
            }
            Section {
                ForEach(due) { entry in
                    TaskRow(
                        task: entry.task,
                        category: entry.task.categoryId.flatMap { categories[$0] },
                        hidesDoDate: true)
                }
                .onMove(perform: model.mover(for: due.map(\.task)))
            } header: {
                DayHeader(text: DayText.header(Today.localDate(of: Date(), in: .current)))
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
        .selectionMode(taskIds: model.today.map(\.id))
        .navigationTitle("Today")
        .navigationSubtitle(TaskCount.describe(model.today.count))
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
