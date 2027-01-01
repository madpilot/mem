import MemKit
import SwiftUI

struct TodayView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let categories = model.categories
        List {
            ForEach(model.today) { entry in
                TaskRow(
                    task: entry.task,
                    category: entry.task.categoryId.flatMap { categories[$0]?.name },
                    overdue: entry.overdue)
            }
        }
        .overlay {
            if model.today.isEmpty {
                ContentUnavailableView(
                    "Nothing for today", systemImage: "sun.max",
                    description: Text("Tasks due or scheduled for today show up here."))
            }
        }
        .refreshable { await model.sync() }
        .navigationTitle("Today")
    }
}

#Preview {
    NavigationStack { TodayView() }
        .environment(AppModel.demo())
}
