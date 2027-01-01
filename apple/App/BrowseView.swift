import MemKit
import SwiftUI

struct BrowseView: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var editing: CategoryDraft?
    @State private var deleting: CategoryItem?
    @State private var blocked: CategoryItem?
    @State private var showsCategories = true
    @State private var drag: CategoryDrag?
    @State private var rowHeight: CGFloat = 48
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
                        .onGeometryChange(for: CGFloat.self) {
                            $0.size.height
                        } action: {
                            rowHeight = $0
                        }
                        .listRowBackground(
                            DropLines(
                                above: lineDepth(above: row, in: rows),
                                below: lineDepth(below: row, in: rows))
                        )
                        .onDrag {
                            drag = CategoryDrag(id: row.id, depth: row.depth)
                            return NSItemProvider(object: row.id as NSString)
                        }
                        .onDrop(
                            of: [.text],
                            delegate: RowDrop(
                                row: row, rows: rows, rowHeight: rowHeight, drag: $drag
                            ) { id, drop in
                                model.moveCategory(id, to: drop)
                            }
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

    // The drop line sits on the top edge of the row below the gap, or on the bottom edge of the
    // last row when the gap is at the end.
    private func lineDepth(above row: OutlineRow, in rows: [OutlineRow]) -> Int? {
        guard let drag, let gap = drag.gap else { return nil }
        let remaining = Today.removingSubtree(of: drag.id, from: rows)
        guard gap < remaining.count, remaining[gap].id == row.id else { return nil }
        return drag.dropDepth
    }

    private func lineDepth(below row: OutlineRow, in rows: [OutlineRow]) -> Int? {
        guard let drag, let gap = drag.gap else { return nil }
        let remaining = Today.removingSubtree(of: drag.id, from: rows)
        guard gap == remaining.count, remaining.last?.id == row.id else { return nil }
        return drag.dropDepth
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
            .padding(.leading, CGFloat(row.depth) * CategoryDrag.indent)
            .padding(.vertical, 4)
        }
        .navigationLinkIndicatorVisibility(.hidden)
    }
}

/// A category being dragged, and the gap and depth it would drop into.
private struct CategoryDrag: Equatable {
    static let indent: CGFloat = 28

    let id: String
    let depth: Int
    /// Where the finger was when the drag first reached a row. Moving right of it nests the
    /// category deeper, so grabbing a row anywhere along its width starts at its own depth.
    var startX: CGFloat?
    var gap: Int?
    var dropDepth = 0
}

private struct RowDrop: DropDelegate {
    let row: OutlineRow
    let rows: [OutlineRow]
    let rowHeight: CGFloat
    @Binding var drag: CategoryDrag?
    let commit: (String, CategoryDrop) -> Void

    func validateDrop(info: DropInfo) -> Bool {
        drag != nil
    }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        guard var current = drag else { return nil }
        let remaining = Today.removingSubtree(of: current.id, from: rows)
        let gap: Int
        if let index = remaining.firstIndex(where: { $0.id == row.id }) {
            gap = info.location.y < rowHeight / 2 ? index : index + 1
        } else {
            // Over the dragged category or beneath it: its own place, so a sideways move alone
            // changes its depth.
            gap = rows.firstIndex { $0.id == current.id } ?? 0
        }
        let startX = current.startX ?? info.location.x
        let levels = Int(((info.location.x - startX) / CategoryDrag.indent).rounded())
        let depths = Today.dropDepths(at: gap, in: remaining)
        current.startX = startX
        current.gap = gap
        current.dropDepth = min(max(current.depth + levels, depths.lowerBound), depths.upperBound)
        if current != drag {
            drag = current
        }
        return DropProposal(operation: .move)
    }

    func dropExited(info: DropInfo) {
        drag?.gap = nil
    }

    func performDrop(info: DropInfo) -> Bool {
        guard let current = drag, let gap = current.gap else { return false }
        let remaining = Today.removingSubtree(of: current.id, from: rows)
        commit(current.id, Today.drop(at: gap, depth: current.dropDepth, in: remaining))
        drag = nil
        return true
    }
}

// Drawn in the row's background, which spans the whole cell, so the lines sit on its edges where
// the separators are.
private struct DropLines: View {
    let above: Int?
    let below: Int?

    var body: some View {
        ZStack {
            Color(.secondarySystemGroupedBackground)
            VStack(spacing: 0) {
                DropLine(depth: above).opacity(above == nil ? 0 : 1)
                Spacer()
                DropLine(depth: below).opacity(below == nil ? 0 : 1)
            }
        }
    }
}

private struct DropLine: View {
    let depth: Int?

    var body: some View {
        HStack(spacing: 0) {
            Circle()
                .strokeBorder(Theme.accent, lineWidth: 2)
                .frame(width: 8, height: 8)
            Rectangle()
                .fill(Theme.accent)
                .frame(height: 2)
        }
        // Lines up with the row's icon at that depth, past the list's own 20 point inset.
        .padding(.leading, 20 + CGFloat(depth ?? 0) * CategoryDrag.indent)
        .padding(.trailing, 20)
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
        .selectionMode(taskIds: tasks.map(\.id))
    }
}

struct CategoryTasksView: View {
    @Environment(AppModel.self) private var model
    let category: CategoryItem

    var body: some View {
        let tasks = model.openTasks(in: category)
        List {
            ForEach(tasks) { task in
                TaskRow(task: task, showsNotes: true)
            }
            .onMove(perform: model.mover(for: tasks))
        }
        .listStyle(.plain)
        .overlay {
            if tasks.isEmpty {
                ContentUnavailableView("No open tasks", systemImage: "checkmark.circle")
            }
        }
        .refreshable { await model.sync() }
        .selectionMode(taskIds: tasks.map(\.id))
        .navigationTitle(category.name)
        .navigationSubtitle(TaskCount.describe(tasks.count))
    }
}

#Preview {
    NavigationStack { BrowseView() }
        .environment(AppModel.demo())
}
