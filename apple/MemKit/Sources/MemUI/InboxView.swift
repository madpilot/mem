import MemKit
import SwiftUI

struct InboxView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let subtitle = TaskCount.describe(model.inbox.count)
        TaskList {
            PageTitle(title: "Inbox", subtitle: subtitle)
            NestedTaskRows(rows: model.inbox, showsNotes: true)
            AddTaskRow(preset: AddPreset())
        }
        .taskListStyle()
        .overlay {
            if model.inbox.isEmpty {
                ContentUnavailableView(
                    "Inbox zero", systemImage: "tray",
                    description: Text("Tasks added without a category land here."))
            }
        }
        .refreshable { await model.sync() }
        .selectionMode(taskIds: model.inbox.map(\.id))
        .pageTitle("Inbox", subtitle: subtitle)
    }
}

#if DEBUG
    #Preview {
        NavigationStack { InboxView() }
            .environment(AppModel.demo())
    }
#endif
