import MemKit
import SwiftUI

/// Every day from today, with a week strip to jump between them.
struct UpcomingView: View {
    @Environment(AppModel.self) private var model
    @State private var selected = Today.localDate(of: Date(), in: .current)
    @State private var choosingMonth = false

    /// Days listed even when nothing is planned, so there's always somewhere to add to.
    private static let minimumDays = 60

    var body: some View {
        let today = Today.localDate(of: Date(), in: .current)
        let days = Upcoming.everyDay(model.upcoming, from: today, count: Self.minimumDays)
        let busy = Set(days.filter { !$0.tasks.isEmpty }.map(\.date))
        ScrollViewReader { proxy in
            VStack(spacing: 0) {
                WeekStrip(
                    selected: $selected, today: today, busy: busy,
                    onMonth: { choosingMonth = true })
                Divider()
                TaskList {
                    ForEach(days) { day in
                        Section {
                            // Each day nests on its own: a sub-task planned for another day than
                            // its parent shows on its own day too.
                            NestedTaskRows(
                                rows: model.nested(day.tasks), showsCategory: true,
                                hidesDoDate: true)
                            AddTaskRow(preset: AddPreset(day: day.date), opensOnRequest: false)
                        } header: {
                            UpcomingHeader(
                                title: DayText.header(day.date), isEmpty: day.tasks.isEmpty
                            ) { model.startAdding(on: day.date) }
                        }
                        .id(day.date)
                    }
                }
                .taskListStyle()
                .refreshable { await model.sync() }
            }
            .onChange(of: selected) { _, day in
                withAnimation { proxy.scrollTo(day, anchor: .top) }
            }
        }
        // The day's own "Add task" row may be scrolled out of the list, so quick add opens on it.
        .onChange(of: model.addInListRequests) { model.startAdding(on: selected) }
        .onChange(of: model.weekStep) { _, step in
            guard let step else { return }
            model.weekStep = nil
            selected = Self.day(weeks: step.weeks, from: selected, today: today)
        }
        .selectionMode(taskIds: model.upcoming.flatMap { model.nested($0.tasks) }.map(\.id))
        .navigationTitle("Upcoming")
        .inlineNavigationTitle()
        .sheet(isPresented: $choosingMonth) {
            MonthPicker(selected: $selected, today: today)
        }
    }
}

extension UpcomingView {
    /// The day `weeks` on from `day`, or back, though not before today.
    fileprivate static func day(weeks: Int, from day: String, today: String) -> String {
        guard let date = DayText.date(day),
            let moved = Calendar.current.date(byAdding: .day, value: weeks * 7, to: date)
        else { return day }
        return max(Today.localDate(of: moved, in: .current), today)
    }
}

private struct UpcomingHeader: View {
    @Environment(\.isInSplitLayout) private var isInSplitLayout
    let title: String
    let isEmpty: Bool
    let onAdd: () -> Void

    var body: some View {
        HStack {
            Text(title)
                .font(.subheadline.weight(.semibold))
                // Colors, not hierarchical styles: a list header renders .primary as secondary.
                .foregroundStyle(isEmpty ? Color.secondary : Color.primary)
            Spacer()
            // The day's own "Add task" row does this in the split layout.
            if !isInSplitLayout {
                Button("Add Task", systemImage: "plus", action: onAdd)
                    .labelStyle(.iconOnly)
                    .font(.title3)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }
}

/// Seven days at a time, swiped a week at a time. The selected day is filled, today is in the
/// accent colour, and a dot marks days with tasks.
private struct WeekStrip: View {
    @Binding var selected: String
    let today: String
    let busy: Set<String>
    let onMonth: () -> Void
    @State private var week: Date?

    /// How far ahead the strip goes. Upcoming has no end, but a year of swiping is plenty.
    private static let weeks = 53

    var body: some View {
        let mondays = Self.weekStarts(from: today)
        VStack(alignment: .leading, spacing: 10) {
            Button(action: onMonth) {
                HStack(spacing: 4) {
                    Text(Self.month(of: week ?? mondays.first ?? Date(), selected: selected))
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold))
                }
                .font(.title3.weight(.semibold))
            }
            .tint(.primary)
            .padding(.horizontal)
            #if os(iOS)
                TabView(selection: $week) {
                    ForEach(mondays, id: \.self) { monday in
                        weekRow(monday).tag(Optional(monday))
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
                .frame(height: 76)
            #else
                // The Mac has no paging TabView, so it shows the week being viewed.
                weekRow(week ?? mondays.first ?? Date())
                    .frame(height: 76)
            #endif
        }
        .padding(.vertical, 8)
        .onChange(of: selected) { _, day in
            // A day picked from the month sheet may be in a week that isn't showing.
            guard let date = DayText.date(day),
                let monday = Self.weekStart(of: date),
                monday != week
            else { return }
            withAnimation { week = monday }
        }
    }

    private func weekRow(_ monday: Date) -> some View {
        HStack(spacing: 0) {
            ForEach(0..<7, id: \.self) { offset in
                let date =
                    Calendar.current.date(byAdding: .day, value: offset, to: monday) ?? monday
                let day = Today.localDate(of: date, in: .current)
                DayCell(
                    date: date, isSelected: day == selected, isToday: day == today,
                    isPast: day < today, isBusy: busy.contains(day)
                ) { selected = day }
                .frame(maxWidth: .infinity)
            }
        }
        .padding(.horizontal, 8)
    }

    /// Names the week by the selected day's month when it's in view. Otherwise a week spanning
    /// two months is named by its Thursday, the month most of it is in.
    private static func month(of monday: Date, selected: String) -> String {
        let calendar = Calendar.current
        let sunday = calendar.date(byAdding: .day, value: 7, to: monday) ?? monday
        let thursday = calendar.date(byAdding: .day, value: 3, to: monday) ?? monday
        let day = DayText.date(selected).flatMap { $0 >= monday && $0 < sunday ? $0 : nil }
        return (day ?? thursday).formatted(.dateTime.month().year())
    }

    static func weekStart(of date: Date) -> Date? {
        Calendar.current.dateInterval(of: .weekOfYear, for: date)?.start
    }

    private static func weekStarts(from today: String) -> [Date] {
        guard let first = DayText.date(today).flatMap(weekStart(of:)) else { return [] }
        return (0..<weeks).compactMap {
            Calendar.current.date(byAdding: .weekOfYear, value: $0, to: first)
        }
    }
}

private struct DayCell: View {
    let date: Date
    let isSelected: Bool
    let isToday: Bool
    let isPast: Bool
    let isBusy: Bool
    let onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            VStack(spacing: 6) {
                Text(date.formatted(.dateTime.weekday(.narrow)))
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.secondary)
                Text(date.formatted(.dateTime.day()))
                    .font(.title3)
                    .foregroundStyle(numberColor)
                    .frame(width: 40, height: 40)
                    .background(isSelected ? Theme.accent : .clear, in: .circle)
                Circle()
                    .fill(isBusy && !isPast ? Color.secondary : .clear)
                    .frame(width: 4, height: 4)
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        // Past days have nothing in Upcoming to scroll to.
        .disabled(isPast)
    }

    private var numberColor: Color {
        if isSelected {
            return .white
        }
        if isToday {
            return Theme.accent
        }
        return isPast ? .secondary : .primary
    }
}

/// A month calendar for jumping further than swiping weeks is comfortable.
private struct MonthPicker: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var selected: String
    let today: String
    @State private var date = Date()

    var body: some View {
        NavigationStack {
            DatePicker(
                "Day", selection: $date, in: (DayText.date(today) ?? Date())...,
                displayedComponents: .date
            )
            .datePickerStyle(.graphical)
            .padding(.horizontal)
            .navigationTitle("Go to Day")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                        .barButtonLabel()
                }
            }
        }
        .tint(Theme.accent)
        .presentationDetents([.medium])
        .macSheetSize(width: 360, height: 400)
        .onAppear { date = DayText.date(selected) ?? Date() }
        .onChange(of: date) { _, picked in
            selected = Today.localDate(of: picked, in: .current)
            dismiss()
        }
    }
}

#if DEBUG
    #Preview {
        NavigationStack { UpcomingView() }
            .environment(AppModel.demo())
    }
#endif
