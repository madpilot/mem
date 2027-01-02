import SwiftUI

/// A list of tasks. On a Mac it picks its rows itself, as the sidebar does, so AppKit handles
/// the click, Command-click and Shift-click, the arrow keys, and starting a row's drag.
///
/// A tap gesture on each row, or a focusable view around the list, would do the picking and
/// the keys by hand, but both take the mouse-down a row's drag starts from.
struct TaskList<CONTENT: View>: View {
    @Environment(AppModel.self) private var model
    @Environment(\.listFocus) private var listFocus
    @ViewBuilder let content: CONTENT

    var body: some View {
        #if os(macOS)
            let list = List(
                selection: Binding(get: { model.pickedIds }, set: { model.pick($0) })
            ) {
                content
            }
            // Not while an editor is open in it, or it keeps the cursor from the editor.
            .focusable(!model.addingInList)
            // As in Mail, the selected rows turning from grey to the accent show where the keys
            // are, so the ring around the whole list is only noise.
            .focusEffectDisabled()
            // The split layout's keys reach the list through the focus it holds.
            if let listFocus {
                list.focused(listFocus)
            } else {
                list
            }
        #else
            List {
                content
            }
        #endif
    }
}
