import MemKit
import SwiftUI

struct BrowseView: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""

    var body: some View {
        Group {
            if query.trimmingCharacters(in: .whitespaces).isEmpty {
                categoryList
            } else {
                SearchResults(query: query)
            }
        }
        .searchable(
            text: $query, placement: .navigationBarDrawer(displayMode: .always),
            prompt: "Tasks and notes"
        )
        .navigationDestination(for: String.self) { id in
            if let category = model.categories[id] {
                CategoryTasksView(category: category)
            }
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink {
                    SettingsView()
                } label: {
                    Label("Settings", systemImage: "gearshape")
                }
            }
        }
        .navigationTitle("Browse")
    }

    private var categoryList: some View {
        let counts = model.counts
        return List {
            Section("Categories") {
                ForEach(model.outline) { row in
                    NavigationLink(value: row.category.id) {
                        HStack {
                            Label {
                                Text(row.category.name)
                            } icon: {
                                Image(systemName: row.category.isInbox ? "tray" : "number")
                                    .foregroundStyle(Theme.accent)
                            }
                            Spacer()
                            if let count = counts[row.category.id] {
                                Text(count, format: .number)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .padding(.leading, CGFloat(row.depth) * 20)
                    }
                }
            }
        }
        .refreshable { await model.sync() }
    }
}

private struct SearchResults: View {
    @Environment(AppModel.self) private var model
    let query: String

    var body: some View {
        let categories = model.categories
        let tasks = model.search(query)
        List(tasks) { task in
            TaskRow(
                task: task, category: task.categoryId.flatMap { categories[$0] }, showsNotes: true)
        }
        .listStyle(.plain)
        .overlay {
            if tasks.isEmpty {
                ContentUnavailableView.search(text: query)
            }
        }
    }
}

struct CategoryTasksView: View {
    @Environment(AppModel.self) private var model
    let category: CategoryItem

    var body: some View {
        let tasks = model.openTasks(in: category)
        List(tasks) { task in
            TaskRow(task: task, showsNotes: true)
        }
        .listStyle(.plain)
        .overlay {
            if tasks.isEmpty {
                ContentUnavailableView("No open tasks", systemImage: "checkmark.circle")
            }
        }
        .refreshable { await model.sync() }
        .navigationTitle(category.name)
        .navigationSubtitle(TaskCount.describe(tasks.count))
    }
}

#Preview {
    NavigationStack { BrowseView() }
        .environment(AppModel.demo())
}
