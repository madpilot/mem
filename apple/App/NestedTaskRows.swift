import MemKit
import SwiftUI

/// A category's tasks with their sub-tasks indented beneath, which each parent can hide.
struct NestedTaskRows: View {
    let rows: [NestedTask]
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
        ForEach(shown) { row in
            TaskRow(
                task: row.task, showsNotes: true, list: list, isNested: row.isNested,
                progress: row.progress,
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
