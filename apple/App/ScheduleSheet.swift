import MemKit
import SwiftUI

/// Picks a date, and optionally a time, for a do date or deadline.
struct ScheduleSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let title: String
    let onPick: (TaskDate?) -> Void
    @State private var typed = ""
    @State private var day: Date
    @State private var hasTime: Bool
    @State private var time: Date

    init(title: String, date: TaskDate?, onPick: @escaping (TaskDate?) -> Void) {
        self.title = title
        self.onPick = onPick
        let current = date.flatMap { DayText.date(Today.localDate(of: $0, in: .current)) }
        let currentTime = date.flatMap(TaskDateText.time(of:))
        _day = State(initialValue: current ?? Date())
        _hasTime = State(initialValue: currentTime != nil)
        _time = State(initialValue: currentTime ?? Self.nextHour())
    }

    var body: some View {
        let parsed = typedDate
        NavigationStack {
            List {
                Section {
                    TextField("Type a date", text: $typed)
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
                        icon: "\(Calendar.current.component(.day, from: Date())).calendar")
                    quick(.tomorrow, "Tomorrow", icon: "sun.max")
                    quick(.nextWeek, "Next Week", icon: "arrow.right.circle")
                    Button {
                        pick(nil)
                    } label: {
                        Label("No Date", systemImage: "nosign")
                    }
                    .tint(.secondary)
                }
                Section {
                    DatePicker("Date", selection: $day, displayedComponents: .date)
                        .datePickerStyle(.graphical)
                    Toggle(isOn: $hasTime.animation()) {
                        Label("Time", systemImage: "clock")
                    }
                    if hasTime {
                        DatePicker("At", selection: $time, displayedComponents: .hourAndMinute)
                    }
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", role: .cancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", role: .confirm) { pick(chosen) }
                }
            }
        }
        .tint(Theme.accent)
    }

    private func quick(_ quick: QuickDate, _ name: String, icon: String) -> some View {
        let day = quick.day(now: Date(), timeZone: .current)
        return Button {
            pick(.floatingDate(date: day))
        } label: {
            HStack {
                Label(name, systemImage: icon)
                Spacer()
                Text(DayText.date(day)?.formatted(.dateTime.weekday(.abbreviated)) ?? "")
                    .foregroundStyle(.secondary)
            }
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
