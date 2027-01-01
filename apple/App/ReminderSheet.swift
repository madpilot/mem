import MemKit
import SwiftUI

/// Picks when a new reminder goes off: relative to the task's dates, or at a set time.
struct ReminderSheet: View {
    @Environment(\.dismiss) private var dismiss
    let hasDoDate: Bool
    let hasDeadline: Bool
    let onAdd: (AlarmItem.Trigger, Bool) -> Void
    @State private var isPriority = false
    @State private var at = Calendar.current.dateInterval(of: .hour, for: Date())?.end ?? Date()

    /// Offsets offered before a date, in minutes.
    private static let offsets = [0, -10, -30, -60, -24 * 60]

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Toggle(isOn: $isPriority) {
                        Label("Priority", systemImage: "alarm.waves.left.and.right")
                    }
                } footer: {
                    Text("Priority reminders are time sensitive, so they come through a Focus.")
                }
                if hasDoDate {
                    relative(.doDate, "Around the do date")
                }
                if hasDeadline {
                    relative(.deadline, "Around the deadline")
                }
                Section("At a set time") {
                    DatePicker("Date and time", selection: $at, in: Date()...)
                    Button("Add") {
                        add(.at(.instant(Instant.format(at))))
                    }
                }
            }
            .navigationTitle("Add Reminder")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", role: .cancel) { dismiss() }
                }
            }
        }
        .tint(Theme.accent)
    }

    private func relative(_ anchor: AlarmItem.Anchor, _ header: String) -> some View {
        Section(header) {
            ForEach(Self.offsets, id: \.self) { offset in
                let trigger = AlarmItem.Trigger.relative(anchor: anchor, offsetMinutes: offset)
                Button(AlarmText.describe(trigger)) { add(trigger) }
            }
        }
    }

    private func add(_ trigger: AlarmItem.Trigger) {
        onAdd(trigger, isPriority)
        dismiss()
    }
}
