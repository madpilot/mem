import MemKit
import SwiftUI

struct UpcomingView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let categories = model.categories
        List {
            ForEach(model.upcoming) { day in
                Section {
                    ForEach(day.tasks) { task in
                        TaskRow(
                            task: task, category: task.categoryId.flatMap { categories[$0] },
                            hidesDoDate: true)
                    }
                } header: {
                    DayHeader(text: DayText.header(day.date))
                }
            }
        }
        .listStyle(.plain)
        .overlay {
            if model.upcoming.isEmpty {
                ContentUnavailableView(
                    "Nothing coming up", systemImage: "calendar",
                    description: Text("Tasks with a do date or deadline show up here by day."))
            }
        }
        .refreshable { await model.sync() }
        .navigationTitle("Upcoming")
    }
}

#Preview {
    NavigationStack { UpcomingView() }
        .environment(AppModel.demo())
}
