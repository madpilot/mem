import MemKit
import SwiftUI

struct BrowseView: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var showsCategories = true
    @State private var showsArchived = false

    var body: some View {
        Group {
            if query.trimmingCharacters(in: .whitespaces).isEmpty {
                categoryList
            } else {
                SearchResults(query: query)
            }
        }
        .searchable(
            text: $query, placement: .alwaysVisible,
            prompt: "Tasks and notes"
        )
        .navigationDestination(for: String.self) { id in
            if let category = model.categories[id] {
                CategoryTasksView(category: category)
            }
        }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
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
        List {
            Section {
                if showsCategories {
                    CategoryRows(isCompact: false) { $0 }
                }
            } header: {
                header
            }
            if !model.archivedCategories.isEmpty {
                Section {
                    if showsArchived {
                        ArchivedCategoryRows(isCompact: false) { $0 }
                    }
                } header: {
                    Button {
                        withAnimation { showsArchived.toggle() }
                    } label: {
                        HStack {
                            Text("Archived")
                            Spacer()
                            Image(systemName: "chevron.down")
                                .rotationEffect(.degrees(showsArchived ? 0 : -90))
                        }
                    }
                    .buttonStyle(.borderless)
                    .tint(.secondary)
                    .accessibilityLabel(showsArchived ? "Hide Archived" : "Show Archived")
                }
            }
        }
        .overlay {
            if model.outline.allSatisfy(\.category.isInbox) {
                ContentUnavailableView {
                    Label("No categories", systemImage: "number")
                } description: {
                    Text("Tap + to add one.")
                }
            }
        }
        .refreshable { await model.sync() }
    }

    private var header: some View {
        HStack(spacing: 20) {
            Text("Categories")
                .font(.title3.weight(.semibold))
                .foregroundStyle(Color.primary)
            Spacer()
            Button("Add Category", systemImage: "plus") {
                model.categoryDraft = CategoryDraft(parentId: nil)
            }
            Button(
                showsCategories ? "Hide Categories" : "Show Categories",
                systemImage: "chevron.down"
            ) {
                withAnimation { showsCategories.toggle() }
            }
            .rotationEffect(.degrees(showsCategories ? 0 : -90))
        }
        .labelStyle(.iconOnly)
        .buttonStyle(.borderless)
        .tint(.primary)
        .font(.body.weight(.medium))
        .textCase(nil)
        .padding(.bottom, 4)
    }
}

struct SearchResults: View {
    @Environment(AppModel.self) private var model
    let query: String

    var body: some View {
        let rows = model.nested(model.search(query))
        TaskList {
            NestedTaskRows(rows: rows, showsCategory: true, showsNotes: true, reorders: false)
        }
        .taskListStyle()
        .overlay {
            if rows.isEmpty {
                ContentUnavailableView.search(text: query)
            }
        }
        .selectionMode(taskIds: rows.map(\.id))
    }
}

struct CategoryTasksView: View {
    @Environment(AppModel.self) private var model
    let category: CategoryItem

    var body: some View {
        let tasks = model.openTasks(in: category)
        let subtitle = TaskCount.describe(tasks.count)
        TaskList {
            PageTitle(title: category.name, subtitle: subtitle)
            NestedTaskRows(rows: tasks, showsNotes: true)
            AddTaskRow(preset: AddPreset(categoryId: category.id))
        }
        .taskListStyle()
        .overlay {
            if tasks.isEmpty {
                ContentUnavailableView("No open tasks", systemImage: "checkmark.circle")
            }
        }
        .refreshable { await model.sync() }
        .selectionMode(taskIds: tasks.map(\.id))
        .pageTitle(category.name, subtitle: subtitle)
    }
}

#if DEBUG
    #Preview {
        NavigationStack { BrowseView() }
            .environment(AppModel.demo())
    }
#endif
