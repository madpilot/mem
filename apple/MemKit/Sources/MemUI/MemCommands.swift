import MemKit
import SwiftUI

/// The menu bar on the Mac and the iPad, which also lists the shortcuts while Command is held.
/// The task commands act on the picked tasks, or the one open.
///
/// Return, Escape, Delete, the arrow keys and the single-letter keys aren't here: a menu item
/// would take them from the text fields. The split layout's list handles them instead, and
/// Keyboard Shortcuts in the Help menu lists them.
public struct MemCommands: Commands {
    let model: AppModel

    public init(model: AppModel) {
        self.model = model
    }

    public var body: some Commands {
        let isSignedIn = model.phase == .signedIn
        let hasTargets = !model.targetTaskIds.isEmpty
        CommandGroup(replacing: .newItem) {
            Button("New Task") { model.adding = true }
                .keyboardShortcut("n")
                .disabled(!isSignedIn)
            Button("Sync Now") { Task { await model.sync() } }
                .keyboardShortcut("s")
                .disabled(!isSignedIn || !model.canSync || model.isSyncing)
        }
        // Replaces Find and the spelling menus, whose Command-F would win over this one. Text
        // fields keep spelling in their own right-click menu.
        CommandGroup(replacing: .textEditing) {
            Button("Search") { model.searchRequests += 1 }
                .keyboardShortcut("f")
                .disabled(!isSignedIn)
        }
        CommandGroup(before: .sidebar) {
            Button("Inbox") { model.sidebarItem = .inbox }
                .keyboardShortcut("1")
            Button("Today") { model.sidebarItem = .today }
                .keyboardShortcut("2")
            Button("Upcoming") { model.sidebarItem = .upcoming }
                .keyboardShortcut("3")
            Divider()
        }
        CommandMenu("Task") {
            Button("Complete") { model.toggleTargets() }
                .keyboardShortcut(.return)
                .disabled(!hasTargets)
            Button("Duplicate") { model.duplicateTargets() }
                .keyboardShortcut("d")
                .disabled(!hasTargets)
            Divider()
            Button("Move To…") { model.choosing = .category }
                .keyboardShortcut("m", modifiers: [.command, .shift])
                .disabled(!hasTargets)
            Button("Priority…") { model.choosing = .priority }
                .keyboardShortcut("p", modifiers: [.command, .shift])
                .disabled(!hasTargets)
            Divider()
            Button("Delete…") { model.confirmingDelete = true }
                .keyboardShortcut(.delete)
                .disabled(!hasTargets)
        }
        CommandGroup(after: .help) {
            Button("Keyboard Shortcuts") { model.showingShortcuts = true }
                .keyboardShortcut("/")
                .disabled(!isSignedIn)
        }
    }
}
