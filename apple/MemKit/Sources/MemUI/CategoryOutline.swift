import MemKit
import SwiftUI

private let collapsedKey = "collapsedCategories"

/// The category tree's rows, below the Inbox: collapsible, reordered and re-parented by dragging,
/// with swipe and context menu actions. Browse and the sidebar both list them, each linking a
/// row to its own navigation value.
struct CategoryRows<VALUE: Hashable>: View {
    @Environment(AppModel.self) private var model
    let isCompact: Bool
    let value: (String) -> VALUE
    @State private var drag: CategoryDrag?
    /// The category a dragged task is over, which would take the task if it were dropped.
    @State private var taskTarget: String?
    @State private var rowHeight: CGFloat = 48
    @AppStorage(collapsedKey) private var storedCollapsedIds = ""
    // Writing to AppStorage drops the animation, so the rows collapse from a copy in State.
    @State private var collapsedIds = UserDefaults.standard.string(forKey: collapsedKey) ?? ""

    var body: some View {
        let counts = model.counts
        let rows = rows
        let parents = Set(model.outline.compactMap(\.category.parentId))
        let collapsed = collapsed
        let draggedTask = model.taskDrag.flatMap { model.task(id: $0.id) }
        ForEach(rows) { row in
            CategoryRow(
                row: row, value: value(row.id), count: counts[row.id],
                isParent: parents.contains(row.id),
                isCollapsed: collapsed.contains(row.id), isCompact: isCompact,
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
                    below: lineDepth(below: row, in: rows),
                    background: background(of: row),
                    indent: indent)
            )
            .listRowDrag {
                // A cancelled drag is never cleared, so each kind clears the other as it starts.
                model.taskDrag = nil
                drag = CategoryDrag(id: row.id, depth: row.depth)
                return NSItemProvider(object: row.id as NSString)
            }
            .onDrop(
                of: [.text],
                delegate: RowDrop(
                    row: row, rows: rows, rowHeight: rowHeight, indent: indent, drag: $drag,
                    task: draggedTask,
                    taskTarget: $taskTarget,
                    commit: { id, drop in model.moveCategory(id, to: drop) },
                    moveTask: { task in
                        model.taskDrag = nil
                        model.edit(task.id, .category(row.id))
                    })
            )
            .swipeActions(edge: .trailing) {
                Button {
                    model.requestDeleteCategory(row.category)
                } label: {
                    Label("Delete", systemImage: "trash")
                        .labelStyle(.iconOnly)
                }
                .tint(.red)
                Button {
                    model.setArchived(row.category, true)
                } label: {
                    Label("Archive", systemImage: "archivebox")
                        .labelStyle(.iconOnly)
                }
                .tint(.indigo)
                Button {
                    model.categoryDraft = CategoryDraft(editing: row.category)
                } label: {
                    Label("Edit", systemImage: "pencil")
                        .labelStyle(.iconOnly)
                }
                .tint(.gray)
            }
            .contextMenu {
                Button("Edit", systemImage: "pencil") {
                    model.categoryDraft = CategoryDraft(editing: row.category)
                }
                Button("Add Sub-category", systemImage: "plus") {
                    model.categoryDraft = CategoryDraft(parentId: row.id)
                }
                Button("Archive", systemImage: "archivebox") {
                    model.setArchived(row.category, true)
                }
                Divider()
                Button("Delete", systemImage: "trash", role: .destructive) {
                    model.requestDeleteCategory(row.category)
                }
            }
            // Last, so a sidebar's selection sees it; a wrapping modifier after it hides it.
            .tag(value(row.id))
        }
        .onChange(of: collapsedIds) { storedCollapsedIds = collapsedIds }
        .onChange(of: model.taskDrag?.id) { _, id in
            if id != nil {
                drag = nil
            }
        }
    }

    private func background(of row: OutlineRow) -> Color {
        if taskTarget == row.id {
            return Theme.accent.opacity(0.2)
        }
        // A sidebar draws its own selection, which a colour would cover.
        return isCompact ? Color.clear : Color.cardBackground
    }

    private var indent: CGFloat {
        isCompact ? DropLine.compactIndent : DropLine.indent
    }

    private var collapsed: Set<String> {
        Set(collapsedIds.split(separator: ",").map(String.init))
    }

    // The Inbox is listed on its own, and the children of a collapsed category are hidden.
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
}

/// The archived categories, for the foot of Browse and the sidebar. Each opens its tasks, and can
/// be brought back.
struct ArchivedCategoryRows<VALUE: Hashable>: View {
    @Environment(AppModel.self) private var model
    let isCompact: Bool
    let value: (String) -> VALUE

    var body: some View {
        ForEach(model.archivedCategories) { category in
            let label = Label(category.name, systemImage: "archivebox")
                .foregroundStyle(.secondary)
            Group {
                // A sidebar selects its row by tag; Browse pushes the category.
                if isCompact {
                    label
                } else {
                    NavigationLink(value: value(category.id)) { label }
                }
            }
            .swipeActions(edge: .trailing) {
                Button {
                    model.setArchived(category, false)
                } label: {
                    Label("Unarchive", systemImage: "arrow.uturn.backward")
                        .labelStyle(.iconOnly)
                }
                .tint(.indigo)
            }
            .contextMenu {
                Button("Unarchive", systemImage: "arrow.uturn.backward") {
                    model.setArchived(category, false)
                }
            }
            .tag(value(category.id))
        }
    }
}

extension View {
    /// The category editor, and the prompts before deleting one, wherever they're asked for.
    func categoryPrompts(_ model: AppModel) -> some View {
        modifier(CategoryPrompts(model: model))
    }
}

private struct CategoryPrompts: ViewModifier {
    @Bindable var model: AppModel

    func body(content: Content) -> some View {
        content
            .sheet(item: $model.categoryDraft) { draft in
                CategoryEditor(draft: draft)
            }
            .confirmationDialog(
                "Delete \(model.deletingCategory?.name ?? "")?",
                isPresented: isPresent($model.deletingCategory),
                titleVisibility: .visible, presenting: model.deletingCategory
            ) { category in
                Button("Delete Category", role: .destructive) {
                    model.deleteCategory(category.id)
                }
            } message: { category in
                if let impact = model.deletionImpact(of: category.id) {
                    Text(Self.consequences(impact))
                }
            }
    }

    /// Where the category's contents go, or nothing for an empty category.
    static func consequences(_ impact: CategoryDeletionImpact) -> String {
        var parts: [String] = []
        if impact.taskCount > 0 {
            let tasks =
                impact.taskCount == 1 ? "Its task moves" : "Its \(impact.taskCount) tasks move"
            parts.append("\(tasks) to \(impact.taskTarget.name).")
        }
        if impact.childCount > 0 {
            let children =
                impact.childCount == 1
                ? "Its sub-category moves" : "Its \(impact.childCount) sub-categories move"
            parts.append("\(children) up a level.")
        }
        return parts.joined(separator: " ")
    }

    private func isPresent(_ item: Binding<CategoryItem?>) -> Binding<Bool> {
        Binding(get: { item.wrappedValue != nil }, set: { if !$0 { item.wrappedValue = nil } })
    }
}

/// The chevron that hides a category's sub-categories, and a sidebar section's rows, so the two
/// look the same.
struct DisclosureChevron: View {
    let isCollapsed: Bool
    /// Sized for a sidebar, whose rows are smaller than a full-width list's.
    var isCompact = true
    let label: String
    let action: () -> Void

    #if os(macOS)
        // A Mac sidebar scales text styles in its rows but not in its section headers, so a
        // text style would draw the headers' chevrons larger than the rows'.
        private static let compactFont = Font.system(size: 10, weight: .semibold)
    #else
        private static let compactFont = Font.caption.weight(.semibold)
    #endif

    var body: some View {
        Button(label, systemImage: "chevron.down", action: action)
            .labelStyle(.iconOnly)
            .buttonStyle(.borderless)
            .tint(.primary)
            .font(isCompact ? Self.compactFont : .body)
            .rotationEffect(.degrees(isCollapsed ? -90 : 0))
    }
}

/// One category in the outline: its name, open task count and, for a parent, a chevron to hide
/// its sub-categories.
private struct CategoryRow<VALUE: Hashable>: View {
    let row: OutlineRow
    let value: VALUE
    let count: Int?
    let isParent: Bool
    let isCollapsed: Bool
    /// Sized for a sidebar, whose rows are smaller than a full-width list's.
    let isCompact: Bool
    let toggle: () -> Void

    var body: some View {
        // A sidebar selects its row by tag, and draws the highlight; Browse pushes the category.
        if isCompact {
            content
        } else {
            NavigationLink(value: value) { content }
                .navigationLinkIndicatorVisibility(.hidden)
        }
    }

    private var content: some View {
        HStack(spacing: isCompact ? 8 : 14) {
            Image(systemName: "number")
                .font(isCompact ? .body : .title3)
                .foregroundStyle(row.depth == 0 ? Theme.accent : .secondary)
                .frame(width: isCompact ? 18 : 26)
            Text(row.category.name)
                .lineLimit(1)
                .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
            Spacer()
            if let count {
                Text(count, format: .number)
                    .foregroundStyle(.secondary)
                    .font(isCompact ? .callout : .body)
            }
            if isParent {
                DisclosureChevron(
                    isCollapsed: isCollapsed, isCompact: isCompact,
                    label: isCollapsed ? "Show Sub-categories" : "Hide Sub-categories",
                    action: toggle)
            }
        }
        .padding(
            .leading, CGFloat(row.depth) * (isCompact ? DropLine.compactIndent : DropLine.indent)
        )
        .padding(.vertical, isCompact ? 0 : 4)
    }
}

/// A category being dragged, and the gap and depth it would drop into.
private struct CategoryDrag: Equatable {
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
    let indent: CGFloat
    @Binding var drag: CategoryDrag?
    /// A task dragged from a list, which a category takes rather than making room for it.
    let task: TaskItem?
    @Binding var taskTarget: String?
    let commit: (String, CategoryDrop) -> Void
    let moveTask: (TaskItem) -> Void

    func validateDrop(info: DropInfo) -> Bool {
        drag != nil || task != nil
    }

    func dropEntered(info: DropInfo) {
        if let task, task.categoryId != row.id {
            taskTarget = row.id
        }
    }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        if let task {
            // Dropping a task where it already is would do nothing, so it's refused.
            return DropProposal(operation: task.categoryId == row.id ? .forbidden : .move)
        }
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
        let levels = Int(((info.location.x - startX) / indent).rounded())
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
        if taskTarget == row.id {
            taskTarget = nil
        }
    }

    func performDrop(info: DropInfo) -> Bool {
        if let task {
            taskTarget = nil
            guard task.categoryId != row.id else { return false }
            moveTask(task)
            return true
        }
        guard let current = drag, let gap = current.gap else { return false }
        let remaining = Today.removingSubtree(of: current.id, from: rows)
        commit(current.id, Today.drop(at: gap, depth: current.dropDepth, in: remaining))
        drag = nil
        return true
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
                    TextField("Name", text: $draft.name, prompt: Text("Name"))
                        .labelsHidden()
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
            .formStyle(.grouped)
            .navigationTitle(draft.categoryId == nil ? "Add Category" : "Edit Category")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark") { dismiss() }
                        .barButtonLabel()
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", systemImage: "checkmark", role: .confirm) { save(trimmed) }
                        .barButtonLabel()
                        .disabled(trimmed.isEmpty || taken)
                }
            }
            .onAppear { focused = draft.categoryId == nil }
        }
        .presentationDetents([.medium])
        .macSheetSize(height: 200)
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
