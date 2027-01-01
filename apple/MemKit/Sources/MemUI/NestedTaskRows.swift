import MemKit
import SwiftUI

/// Tasks with their sub-tasks indented beneath, which each parent can hide. Every list uses it,
/// so a parent looks the same wherever it's shown.
struct NestedTaskRows: View {
    @Environment(AppModel.self) private var model
    let rows: [NestedTask]
    /// Names each top-level task's category, where the list isn't already one category's.
    var showsCategory = false
    var showsNotes = false
    /// Leaves out a top-level task's do date where a section header already names the day. A
    /// sub-task can be for another day, so it keeps its own.
    var hidesDoDate = false
    /// Search results aren't in an order of their own, so they can't be dragged into one.
    var reorders = true
    // A comma-separated list, as @AppStorage can't hold a set. IDs of tasks since deleted linger,
    // harmlessly.
    @AppStorage("collapsedTasks") private var collapsedIds = ""

    var body: some View {
        let collapsed = Set(collapsedIds.split(separator: ",").map(String.init))
        let parents = Set(rows.filter(\.isNested).compactMap(\.task.parentTaskId))
        let shown = rows.filter { row in
            !(row.isNested && row.task.parentTaskId.map(collapsed.contains) == true)
        }
        let list = shown.map(\.task)
        let categories = model.categories
        ForEach(shown) { row in
            TaskRow(
                task: row.task,
                category: showsCategory && !row.isNested
                    ? row.task.categoryId.flatMap { categories[$0] } : nil,
                showsNotes: showsNotes, hidesDoDate: hidesDoDate && !row.isNested,
                list: reorders ? list : [],
                isNested: row.isNested, progress: row.progress,
                collapse: parents.contains(row.id)
                    ? SubTaskCollapse(
                        isCollapsed: collapsed.contains(row.id),
                        toggle: { toggle(row.id, in: collapsed) })
                    : nil)
        }
    }

    private func toggle(_ id: String, in collapsed: Set<String>) {
        var ids = collapsed
        if ids.contains(id) {
            ids.remove(id)
        } else {
            ids.insert(id)
        }
        collapsedIds = ids.sorted().joined(separator: ",")
    }
}
