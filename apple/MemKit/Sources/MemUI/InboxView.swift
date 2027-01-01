import MemKit
import SwiftUI

struct InboxView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        List {
            NestedTaskRows(rows: model.inbox, showsNotes: true)
            AddTaskRow(preset: AddPreset())
        }
        .listStyle(.plain)
        .overlay {
            if model.inbox.isEmpty {
                ContentUnavailableView(
                    "Inbox zero", systemImage: "tray",
                    description: Text("Tasks added without a category land here."))
            }
        }
        .refreshable { await model.sync() }
        .selectionMode(taskIds: model.inbox.map(\.id))
        .navigationTitle("Inbox")
        .navigationSubtitle(TaskCount.describe(model.inbox.count))
    }
}

#if DEBUG
    #Preview {
        NavigationStack { InboxView() }
            .environment(AppModel.demo())
    }
#endif
