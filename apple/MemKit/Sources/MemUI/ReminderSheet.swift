import MemKit
import SwiftUI

/// Picks when a new reminder goes off: at a suggested or chosen time, relative to the task's
/// dates, or on arriving at or leaving a place.
struct ReminderSheet: View {
    @Environment(\.dismiss) private var dismiss
    let hasDoDate: Bool
    let hasDeadline: Bool
    let onAdd: (AlarmItem.Trigger, Bool) -> Void
    @State private var isPriority = false
    @State private var choosingTime = false
    @State private var at = Calendar.current.dateInterval(of: .hour, for: Date())?.end ?? Date()

    /// Offsets offered before a date, in minutes.
    private static let offsets = [0, -10, -30, -60, -24 * 60]

    var body: some View {
        NavigationStack {
            Form {
                Section("Suggestions") {
                    ForEach(Suggestion.all(now: Date()), id: \.title) { suggestion in
                        Button {
                            add(.at(.instant(Instant.format(suggestion.date))))
                        } label: {
                            DetailLine(
                                icon: suggestion.icon, title: suggestion.title,
                                detail: suggestion.detail)
                        }
                    }
                }
                Section("Date & Time") {
                    if choosingTime {
                        DatePicker("Date and time", selection: $at, in: Date()...)
                        Button("Add Reminder") { add(.at(.instant(Instant.format(at)))) }
                    } else {
                        Button {
                            withAnimation { choosingTime = true }
                        } label: {
                            DetailLine(icon: "plus", title: "Add", detail: nil)
                        }
                    }
                }
                relative(.doDate, "Before Task", enabled: hasDoDate)
                if hasDeadline {
                    relative(.deadline, "Before Deadline", enabled: true)
                }
                Section("Location") {
                    NavigationLink {
                        LocationReminderView { add($0) }
                    } label: {
                        DetailLine(icon: "mappin.and.ellipse", title: "Add", detail: nil)
                    }
                }
                Section {
                    Toggle(isOn: $isPriority) {
                        Label("Priority", systemImage: "alarm.waves.left.and.right")
                    }
                    .tint(Theme.accent)
                } footer: {
                    Text("Priority reminders are time sensitive, so they come through a Focus.")
                }
            }
            .formStyle(.grouped)
            .formRowButtons()
            // Rows read as choices, not links, so they take the text colour.
            .tint(.primary)
            .navigationTitle("Reminders")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                        .barButtonLabel()
                }
            }
        }
        .tint(Theme.accent)
        .macSheetSize(height: 620)
    }

    private func relative(_ anchor: AlarmItem.Anchor, _ header: String, enabled: Bool)
        -> some View
    {
        Section {
            Menu {
                ForEach(Self.offsets, id: \.self) { offset in
                    let trigger = AlarmItem.Trigger.relative(anchor: anchor, offsetMinutes: offset)
                    Button(AlarmText.describe(trigger)) { add(trigger) }
                }
            } label: {
                DetailLine(icon: "plus", title: "Add", detail: nil)
            }
            .disabled(!enabled)
        } header: {
            Text(header)
        } footer: {
            if !enabled {
                Text("Add a do date to the task first.")
            }
        }
    }

    private func add(_ trigger: AlarmItem.Trigger) {
        onAdd(trigger, isPriority)
        dismiss()
    }
}

/// A row with an icon, a title and a detail on the right.
private struct DetailLine: View {
    let icon: String
    let title: String
    let detail: String?

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: icon)
                .foregroundStyle(.secondary)
                .frame(width: 24)
            Text(title)
                .foregroundStyle(.primary)
            Spacer()
            if let detail {
                Text(detail).foregroundStyle(.secondary)
            }
        }
        // The whole row takes the click, not just its text, where the button is plain.
        .contentShape(.rect)
    }
}

/// A time a reminder is often wanted at, relative to now.
private struct Suggestion {
    var icon: String
    var title: String
    var date: Date
    var detail: String

    static func all(now: Date) -> [Suggestion] {
        let calendar = Calendar.current
        var suggestions = [
            Suggestion(
                icon: "clock.badge", title: "In 5 minutes", date: now.addingTimeInterval(5 * 60),
                detail: "")
        ]
        // Later today only means something while the evening is still ahead.
        if let evening = calendar.date(bySettingHour: 18, minute: 0, second: 0, of: now),
            evening.timeIntervalSince(now) > 60 * 60
        {
            suggestions.append(
                Suggestion(
                    icon: "clock.arrow.circlepath", title: "Later", date: evening, detail: ""))
        }
        if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now),
            let morning = calendar.date(bySettingHour: 9, minute: 0, second: 0, of: tomorrow)
        {
            suggestions.append(
                Suggestion(icon: "sun.max", title: "Tomorrow", date: morning, detail: ""))
        }
        if let nextWeek = calendar.date(byAdding: .day, value: 7, to: now) {
            suggestions.append(
                Suggestion(
                    icon: "arrow.right.circle", title: "Next week", date: nextWeek,
                    detail: nextWeek.formatted(.dateTime.weekday(.abbreviated).hour().minute())))
        }
        return suggestions.map { suggestion in
            var suggestion = suggestion
            if suggestion.detail.isEmpty {
                suggestion.detail = suggestion.date.formatted(date: .omitted, time: .shortened)
            }
            return suggestion
        }
    }
}
