import SwiftUI

/// The keys the task list answers to. They aren't in the menus, where a single letter would take
/// the key from every text field, so this is where they're found.
struct KeyboardShortcutsView: View {
    @Environment(\.dismiss) private var dismiss

    private static let groups: [(String, [(String, String)])] = [
        (
            "Moving around",
            [
                ("J or ↓", "Next task"),
                ("K or ↑", "Previous task"),
                ("⌘↑ / ⌘↓", "First or last task"),
                ("Return", "Open task"),
                ("Esc", "Close task or clear selection"),
                ("G then I", "Go to Inbox"),
                ("G then T", "Go to Today"),
                ("G then U", "Go to Upcoming"),
                ("⇧← / ⇧→", "Previous or next week in Upcoming"),
                ("M", "Show or hide the sidebar"),
                ("/ or F", "Search"),
            ]
        ),
        (
            "Adding",
            [
                ("A", "Add a task to this list"),
                ("Q or ⌘N", "Quick add"),
            ]
        ),
        (
            "Changing tasks",
            [
                ("E", "Complete"),
                ("X", "Select or deselect"),
                ("⇧J / ⇧K", "Select the next or previous task too"),
                ("T", "Set do date"),
                ("⇧T", "Remove do date"),
                ("1 – 4", "Set priority"),
                ("Y", "Choose priority"),
                ("V", "Move to a category"),
                ("⇧E", "Show or hide sub-tasks"),
                ("Delete", "Delete"),
                ("⌘Z", "Undo, while the banner offers it"),
            ]
        ),
    ]

    var body: some View {
        NavigationStack {
            Form {
                ForEach(Self.groups, id: \.0) { group in
                    Section(group.0) {
                        ForEach(group.1, id: \.0) { shortcut in
                            LabeledContent(shortcut.1) {
                                Text(shortcut.0)
                                    .monospaced()
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            .formStyle(.grouped)
            .navigationTitle("Keyboard Shortcuts")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .barButtonLabel()
                }
            }
        }
        .macSheetSize(width: 420, height: 640)
    }
}
