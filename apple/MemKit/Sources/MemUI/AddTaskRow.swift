import SwiftUI

extension EnvironmentValues {
    /// Lists end in an "Add task" row where there's no floating add button: the split layout.
    @Entry var showsAddRow = false
    /// The task page is beside the list rather than over it.
    @Entry var isInInspector = false
}

/// "Add task" at the foot of a list, which opens quick add in its place, for the list's category
/// or day.
struct AddTaskRow: View {
    @Environment(\.showsAddRow) private var showsAddRow
    let preset: AddPreset
    @State private var isAdding = false

    var body: some View {
        if showsAddRow {
            Group {
                if isAdding {
                    AddTaskView(preset: preset, close: { isAdding = false })
                } else {
                    Button {
                        isAdding = true
                    } label: {
                        HStack(spacing: 10) {
                            Image(systemName: "plus")
                                .foregroundStyle(Theme.accent)
                                .frame(width: 22)
                            Text("Add task")
                                .foregroundStyle(.secondary)
                        }
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .padding(.vertical, 4)
                }
            }
            .listRowSeparator(.hidden)
        }
    }
}
