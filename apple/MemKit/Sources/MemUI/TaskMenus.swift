import MemKit
import SwiftUI

/// Every category, indented by depth, for menus that move tasks.
struct CategoryPicker: View {
    @Environment(AppModel.self) private var model
    /// The task's category, ticked in the menu. `nil` ticks none, as when moving several tasks.
    let selection: String?
    let onPick: (String) -> Void

    var body: some View {
        Picker(
            "Category",
            selection: Binding(get: { selection }, set: { id in if let id { onPick(id) } })
        ) {
            ForEach(model.outline) { row in
                Text(String(repeating: "   ", count: row.depth) + row.category.name)
                    .tag(Optional(row.category.id))
            }
        }
    }
}

struct PriorityPicker: View {
    let selection: Int?
    let onPick: (Int) -> Void

    var body: some View {
        Picker(
            "Priority",
            selection: Binding(get: { selection }, set: { value in if let value { onPick(value) } })
        ) {
            ForEach(1...4, id: \.self) { priority in
                Label("Priority \(priority)", systemImage: "flag.fill")
                    .tint(Priority.color(priority))
                    .tag(Optional(priority))
            }
        }
    }
}

extension View {
    /// The top and bottom bars for picking tasks and changing them together. `taskIds` are the
    /// tasks on this screen, for Select All.
    func selectionMode(taskIds: [String]) -> some View {
        modifier(SelectionMode(taskIds: taskIds))
    }
}

private struct SelectionMode: ViewModifier {
    @Environment(AppModel.self) private var model
    @Environment(\.isInSplitLayout) private var isInSplitLayout
    let taskIds: [String]
    @State private var scheduling = false
    @State private var choosingDeadline = false
    @State private var deleting = false

    func body(content: Content) -> some View {
        let selection = model.selection
        let allSelected = selection.map { Set(taskIds).isSubset(of: $0) } ?? false
        // Picking as the Mac does keeps the window's own toolbar, with the actions in it.
        let inToolbar = isInSplitLayout && !model.selectsByTapping
        content
            .toolbar {
                if let selection {
                    if inToolbar {
                        ToolbarItemGroup(placement: .primaryAction) {
                            Text("\(selection.count) selected")
                                .foregroundStyle(.secondary)
                            actions
                                .disabled(selection.isEmpty)
                        }
                    } else {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Done", systemImage: "xmark") { model.selection = nil }
                        }
                        ToolbarItem(placement: .principal) {
                            Text("\(selection.count) selected")
                                .font(.headline)
                        }
                        ToolbarItem(placement: .primaryAction) {
                            Button(allSelected ? "Deselect All" : "Select All") {
                                model.selection =
                                    allSelected ? [] : selection.union(taskIds)
                            }
                        }
                    }
                }
            }
            .navigationBarBackButtonHidden(selection != nil && !inToolbar)
            .tabBarHidden(selection != nil && !inToolbar)
            .safeAreaInset(edge: .bottom) {
                if let selection, !inToolbar {
                    bar(isEmpty: selection.isEmpty)
                }
            }
            .onChange(of: taskIds, initial: true) { _, ids in
                if isInSplitLayout {
                    model.visibleOrder = ids
                }
            }
            .sheet(isPresented: $scheduling) {
                ScheduleSheet(title: "Do Date", date: nil) { model.editSelected(.doDate($0)) }
            }
            .sheet(isPresented: $choosingDeadline) {
                ScheduleSheet(title: "Deadline", date: nil) { model.editSelected(.deadline($0)) }
            }
            .confirmationDialog(
                deleteTitle(selection?.count ?? 0), isPresented: $deleting,
                titleVisibility: .visible
            ) {
                Button("Delete", role: .destructive) { model.deleteSelected() }
            }
    }

    @ViewBuilder
    private var actions: some View {
        Button("Do Date", systemImage: "calendar") { scheduling = true }
        Menu("Move To…", systemImage: "arrow.right.circle") {
            CategoryPicker(selection: nil) { model.editSelected(.category($0)) }
        }
        Button("Deadline", systemImage: "flag.checkered") { choosingDeadline = true }
        Menu("Priority", systemImage: "flag") {
            PriorityPicker(selection: nil) { model.editSelected(.priority($0)) }
        }
        Button("Delete", systemImage: "trash") { deleting = true }
            .tint(.red)
    }

    private func bar(isEmpty: Bool) -> some View {
        HStack(spacing: 30) {
            actions
        }
        .labelStyle(.iconOnly)
        .font(.title3)
        .tint(.primary)
        .disabled(isEmpty)
        .padding(.horizontal, 28)
        .padding(.vertical, 14)
        .glassEffect(.regular.interactive(), in: .capsule)
        .padding(.bottom, 8)
    }

    private func deleteTitle(_ count: Int) -> String {
        count == 1 ? "Delete 1 task?" : "Delete \(count) tasks?"
    }
}
