import MemKit
import SwiftUI

/// Picks a date, and optionally a time, for a do date or deadline.
struct ScheduleSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let title: String
    let onPick: (TaskDate?) -> Void
    private let hasDate: Bool
    @State private var typed = ""
    @State private var day: Date
    @State private var hasTime: Bool
    @State private var time: Date

    init(title: String, date: TaskDate?, onPick: @escaping (TaskDate?) -> Void) {
        self.title = title
        self.onPick = onPick
        hasDate = date != nil
        let current = date.flatMap { DayText.date(Today.localDate(of: $0, in: .current)) }
        let currentTime = date.flatMap(TaskDateText.time(of:))
        _day = State(initialValue: current ?? Date())
        _hasTime = State(initialValue: currentTime != nil)
        _time = State(initialValue: currentTime ?? Self.nextHour())
    }

    var body: some View {
        let parsed = typedDate
        NavigationStack {
            Form {
                Section {
                    TextField(
                        "Type a \(title.lowercased())", text: $typed,
                        prompt: Text("Type a \(title.lowercased())")
                    )
                    .labelsHidden()
                    .submitLabel(.done)
                    .onSubmit { if let parsed { pick(parsed) } }
                    if let parsed {
                        Button {
                            pick(parsed)
                        } label: {
                            Label(TaskDateText.describe(parsed), systemImage: "return")
                        }
                    }
                }
                Section {
                    quick(
                        .today, "Today",
                        icon: "\(Calendar.current.component(.day, from: Date())).calendar",
                        color: Theme.today)
                    quick(.tomorrow, "Tomorrow", icon: "sun.max", color: .orange)
                    quick(.nextWeek, "Next Week", icon: "arrow.right.circle", color: .purple)
                    quick(.nextMonth, "Next Month", icon: "calendar", color: .purple)
                    if hasDate {
                        Button {
                            pick(nil)
                        } label: {
                            QuickRow(
                                name: "No Date", icon: "nosign", color: .secondary, detail: nil)
                        }
                    }
                }
                // Quick picks read as choices, not links, so they take the text colour.
                .tint(.primary)
                Section {
                    #if os(macOS)
                        MonthCalendar(selection: $day)
                            .padding(.vertical, 4)
                    #else
                        DatePicker("Date", selection: $day, displayedComponents: .date)
                            .datePickerStyle(.graphical)
                            .labelsHidden()
                            .frame(maxWidth: .infinity)
                    #endif
                    Toggle(isOn: $hasTime.animation()) {
                        Label("Time", systemImage: "clock")
                    }
                    if hasTime {
                        DatePicker("At", selection: $time, displayedComponents: .hourAndMinute)
                    }
                }
            }
            .formStyle(.grouped)
            .formRowButtons()
            .navigationTitle(title)
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark", role: .cancel) { dismiss() }
                        .barButtonLabel()
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", systemImage: "checkmark", role: .confirm) { pick(chosen) }
                        .barButtonLabel()
                }
            }
        }
        .tint(Theme.accent)
        .macSheetSize(height: 700)
    }

    private func quick(_ quick: QuickDate, _ name: String, icon: String, color: Color)
        -> some View
    {
        let day = quick.day(now: Date(), timeZone: .current)
        let date = DayText.date(day)
        // A month away, the weekday alone doesn't say which week.
        let detail =
            quick == .nextMonth
            ? date?.formatted(.dateTime.day().month(.abbreviated))
            : date?.formatted(.dateTime.weekday(.abbreviated))
        return Button {
            pick(.floatingDate(date: day))
        } label: {
            QuickRow(name: name, icon: icon, color: color, detail: detail)
        }
    }

    /// What the typed text means as a date, read by the same parser as new tasks.
    private var typedDate: TaskDate? {
        model.preview(typed)?.doDate
    }

    private var chosen: TaskDate {
        let date = Today.localDate(of: day, in: .current)
        guard hasTime else { return .floatingDate(date: date) }
        let parts = Calendar.current.dateComponents([.hour, .minute], from: time)
        return .floatingDateTime(
            date: date, time: String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0))
    }

    private func pick(_ date: TaskDate?) {
        onPick(date)
        dismiss()
    }

    private static func nextHour() -> Date {
        Calendar.current.dateInterval(of: .hour, for: Date())?.end ?? Date()
    }
}

private struct QuickRow: View {
    let name: String
    let icon: String
    let color: Color
    let detail: String?

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: icon)
                .font(.title3)
                .foregroundStyle(color)
                .frame(width: 28)
            Text(name).fontWeight(.medium)
            Spacer()
            if let detail {
                Text(detail).foregroundStyle(.secondary)
            }
        }
        // The whole row takes the click, not just its text, where the button is plain.
        .contentShape(.rect)
    }
}
