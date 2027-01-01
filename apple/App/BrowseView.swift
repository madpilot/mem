import MemKit
import SwiftUI

struct BrowseView: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var editing: CategoryDraft?
    @State private var deleting: CategoryItem?
    @State private var blocked: CategoryItem?
    @State private var showsCategories = true
    @AppStorage("collapsedCategories") private var collapsedIds = ""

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
        .sheet(item: $editing) { draft in
            CategoryEditor(draft: draft)
        }
        .confirmationDialog(
            "Delete \(deleting?.name ?? "")?", isPresented: isPresent($deleting),
            titleVisibility: .visible, presenting: deleting
        ) { category in
            Button("Delete Category", role: .destructive) { model.deleteCategory(category.id) }
        }
        .alert(
            "\(blocked?.name ?? "") isn't empty", isPresented: isPresent($blocked),
            presenting: blocked
        ) { _ in
            Button("OK", role: .cancel) {}
        } message: { _ in
            Text("Move or complete its tasks, and move its sub-categories, before deleting it.")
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

    private var collapsed: Set<String> {
        Set(collapsedIds.split(separator: ",").map(String.init))
    }

    // The Inbox has its own tab, and the children of a collapsed category are hidden.
    private var rows: [OutlineRow] {
        let collapsed = collapsed
        var hiddenBelow: Int?
        return model.outline.filter { row in
            guard !row.category.isInbox else { return false }
            if let depth = hiddenBelow {
                if row.depth > depth { return false }
                hiddenBelow = nil
            }
            if collapsed.contains(row.id) {
                hiddenBelow = row.depth
            }
            return true
        }
    }

    private var categoryList: some View {
        let counts = model.counts
        let rows = rows
        let parents = Set(model.outline.compactMap(\.category.parentId))
        return List {
            Section {
                if showsCategories {
                    ForEach(rows) { row in
                        CategoryRow(
                            row: row, count: counts[row.id],
                            isParent: parents.contains(row.id),
                            isCollapsed: collapsed.contains(row.id),
                            toggle: { toggle(row.id) }
                        )
                        .swipeActions(edge: .trailing) {
                            Button {
                                delete(row.category)
                            } label: {
                                Label("Delete", systemImage: "trash")
                                    .labelStyle(.iconOnly)
                            }
                            .tint(.red)
                            Button {
                                editing = CategoryDraft(editing: row.category)
                            } label: {
                                Label("Edit", systemImage: "pencil")
                                    .labelStyle(.iconOnly)
                            }
                            .tint(.gray)
                        }
                        .contextMenu {
                            Button("Edit", systemImage: "pencil") {
                                editing = CategoryDraft(editing: row.category)
                            }
                            Button("Add Sub-category", systemImage: "plus") {
                                editing = CategoryDraft(parentId: row.id)
                            }
                            Divider()
                            Button("Delete", systemImage: "trash", role: .destructive) {
                                delete(row.category)
                            }
                        }
                    }
                    .onMove { from, to in
                        guard let index = from.first else { return }
                        model.moveCategory(rows[index].id, droppedAt: to, in: rows)
                    }
                }
            } header: {
                header
            }
        }
        .overlay {
            if rows.isEmpty {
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
            Text("My Categories")
                .font(.title3.weight(.semibold))
                .foregroundStyle(Color.primary)
            Spacer()
            Button("Add Category", systemImage: "plus") {
                editing = CategoryDraft(parentId: nil)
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

    private func toggle(_ id: String) {
        var ids = collapsed
        if ids.contains(id) {
            ids.remove(id)
        } else {
            ids.insert(id)
        }
        withAnimation { collapsedIds = ids.sorted().joined(separator: ",") }
    }

    private func delete(_ category: CategoryItem) {
        if model.canDeleteCategory(category.id) {
            deleting = category
        } else {
            blocked = category
        }
    }

    private func isPresent(_ item: Binding<CategoryItem?>) -> Binding<Bool> {
        Binding(get: { item.wrappedValue != nil }, set: { if !$0 { item.wrappedValue = nil } })
    }
}

private struct CategoryRow: View {
    let row: OutlineRow
    let count: Int?
    let isParent: Bool
    let isCollapsed: Bool
    let toggle: () -> Void

    var body: some View {
        NavigationLink(value: row.id) {
            HStack(spacing: 14) {
                Image(systemName: "number")
                    .font(.title3)
                    .foregroundStyle(row.depth == 0 ? Theme.accent : .secondary)
                    .frame(width: 26)
                Text(row.category.name)
                    .lineLimit(1)
                    .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
                Spacer()
                if let count {
                    Text(count, format: .number)
                        .foregroundStyle(.secondary)
                }
                if isParent {
                    Button(
                        isCollapsed ? "Show Sub-categories" : "Hide Sub-categories",
                        systemImage: "chevron.down", action: toggle
                    )
                    .labelStyle(.iconOnly)
                    .buttonStyle(.borderless)
                    .tint(.primary)
                    .rotationEffect(.degrees(isCollapsed ? -90 : 0))
                }
            }
            .padding(.leading, CGFloat(row.depth) * 28)
            .padding(.vertical, 4)
        }
        .navigationLinkIndicatorVisibility(.hidden)
    }
}

/// A category being added or edited.
struct CategoryDraft: Identifiable {
    let id: String
    let categoryId: String?
    var name: String
    var parentId: String?

    init(editing category: CategoryItem) {
        id = category.id
        categoryId = category.id
        name = category.name
        parentId = category.parentId
    }

    init(parentId: String?) {
        id = UUID().uuidString
        categoryId = nil
        name = ""
        self.parentId = parentId
    }
}

private struct CategoryEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State var draft: CategoryDraft
    @FocusState private var focused: Bool

    var body: some View {
        let trimmed = draft.name.trimmingCharacters(in: .whitespaces)
        let taken = model.categoryNameTaken(trimmed, except: draft.categoryId)
        NavigationStack {
            Form {
                Section {
                    TextField("Name", text: $draft.name)
                        .focused($focused)
                        .submitLabel(.done)
                        .onSubmit { if !trimmed.isEmpty && !taken { save(trimmed) } }
                } footer: {
                    if taken {
                        Text("Another category is already called \(trimmed).")
                    }
                }
                Section {
                    Picker("Parent", selection: $draft.parentId) {
                        Text("None").tag(String?.none)
                        ForEach(parents) { row in
                            Text(String(repeating: "   ", count: row.depth) + row.category.name)
                                .tag(Optional(row.id))
                        }
                    }
                }
            }
            .navigationTitle(draft.categoryId == nil ? "Add Category" : "Edit Category")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", systemImage: "checkmark", role: .confirm) { save(trimmed) }
                        .disabled(trimmed.isEmpty || taken)
                }
            }
            .onAppear { focused = draft.categoryId == nil }
        }
        .presentationDetents([.medium])
    }

    // A category can't sit under itself or anything beneath it, and the Inbox has no children.
    private var parents: [OutlineRow] {
        var below: Int?
        return model.outline.filter { row in
            if let depth = below {
                if row.depth > depth { return false }
                below = nil
            }
            if row.id == draft.categoryId {
                below = row.depth
                return false
            }
            return !row.category.isInbox
        }
    }

    private func save(_ name: String) {
        if let id = draft.categoryId {
            model.editCategory(id, name: name, parentId: draft.parentId)
        } else {
            model.addCategory(name: name, parentId: draft.parentId)
        }
        dismiss()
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
