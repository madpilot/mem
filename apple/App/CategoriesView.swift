import MemKit
import SwiftUI

struct CategoriesView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        List(model.outline) { row in
            NavigationLink(value: row.category.id) {
                Label(row.category.name, systemImage: row.category.isInbox ? "tray" : "folder")
                    .padding(.leading, CGFloat(row.depth) * 16)
            }
        }
        .navigationDestination(for: String.self) { id in
            if let category = model.categories[id] {
                CategoryTasksView(category: category)
            }
        }
        .refreshable { await model.sync() }
        .navigationTitle("Categories")
    }
}

struct CategoryTasksView: View {
    @Environment(AppModel.self) private var model
    let category: CategoryItem

    var body: some View {
        let tasks = model.openTasks(in: category)
        List(tasks) { task in
            TaskRow(task: task)
        }
        .overlay {
            if tasks.isEmpty {
                ContentUnavailableView("No open tasks", systemImage: "checkmark.circle")
            }
        }
        .refreshable { await model.sync() }
        .navigationTitle(category.name)
    }
}
