import AppIntents
import MemUI

// App Shortcuts are only read from the app's own target, not from a package, so this lives here
// and both apps compile it.
/// The phrases Siri knows without any setup. Each must name the app.
struct MemShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AddTaskIntent(),
            phrases: [
                "Add a task in \(.applicationName)", "Add to \(.applicationName)",
                "New \(.applicationName) task",
            ],
            shortTitle: "Add Task", systemImageName: "plus.circle")
        AppShortcut(
            intent: TodayIntent(),
            phrases: [
                "What's on today in \(.applicationName)", "What's on my \(.applicationName) today",
                "Show Today in \(.applicationName)",
            ],
            shortTitle: "Today", systemImageName: "sun.max")
        AppShortcut(
            intent: MarkTaskDoneIntent(),
            phrases: [
                "Mark \(\.$task) as done in \(.applicationName)",
                "Complete a task in \(.applicationName)",
            ],
            shortTitle: "Mark as Done", systemImageName: "checkmark.circle")
        AppShortcut(
            intent: SnoozeTaskIntent(),
            phrases: [
                "Snooze \(\.$task) in \(.applicationName)",
                "Snooze a reminder in \(.applicationName)",
            ],
            shortTitle: "Snooze", systemImageName: "zzz")
    }
}
