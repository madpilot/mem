#if os(macOS)
    import SwiftUI

    /// A month of days to pick from, for the Mac. The graphical DatePicker there is AppKit's
    /// fixed-size calendar, which sits small in the middle of a sheet with a heavy focus ring;
    /// an iPhone's and iPad's fills the row, so they keep it.
    struct MonthCalendar: View {
        @Binding var selection: Date
        /// The first day of the month showing.
        @State private var month: Date
        @FocusState private var isFocused: Bool

        private static let calendar = Calendar.current
        private static let columns = Array(repeating: GridItem(.flexible(), spacing: 0), count: 7)

        init(selection: Binding<Date>) {
            _selection = selection
            _month = State(initialValue: Self.startOfMonth(selection.wrappedValue))
        }

        var body: some View {
            VStack(spacing: 8) {
                header
                LazyVGrid(columns: Self.columns, spacing: 4) {
                    // By position: two-letter symbols can repeat in some languages.
                    ForEach(Array(Self.weekdaySymbols.enumerated()), id: \.offset) { _, symbol in
                        Text(symbol)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                    }
                    ForEach(days, id: \.self) { day in
                        dayButton(day)
                    }
                }
            }
            .focusable()
            .focused($isFocused)
            .focusEffectDisabled()
            .onKeyPress(.leftArrow) { move(days: -1) }
            .onKeyPress(.rightArrow) { move(days: 1) }
            .onKeyPress(.upArrow) { move(days: -7) }
            .onKeyPress(.downArrow) { move(days: 7) }
            // A quick pick or a typed date can choose a day in another month.
            .onChange(of: selection) { _, day in
                month = Self.startOfMonth(day)
            }
        }

        private var header: some View {
            HStack {
                Text(month.formatted(.dateTime.month(.wide).year()))
                    .font(.headline)
                Spacer()
                Button("Previous Month", systemImage: "chevron.left") { step(months: -1) }
                Button("Today") { selection = Date() }
                Button("Next Month", systemImage: "chevron.right") { step(months: 1) }
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.borderless)
        }

        private func dayButton(_ day: Date) -> some View {
            let calendar = Self.calendar
            let isSelected = calendar.isDate(day, inSameDayAs: selection)
            let isToday = calendar.isDateInToday(day)
            let isInMonth = calendar.isDate(day, equalTo: month, toGranularity: .month)
            return Button {
                selection = day
                isFocused = true
            } label: {
                Text("\(calendar.component(.day, from: day))")
                    .font(.body.weight(isToday || isSelected ? .semibold : .regular))
                    .foregroundStyle(
                        dayColor(isSelected: isSelected, isToday: isToday, isInMonth: isInMonth)
                    )
                    .frame(width: 32, height: 32)
                    .background {
                        if isSelected {
                            Circle().fill(Theme.accent)
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(day.formatted(date: .complete, time: .omitted))
            .accessibilityAddTraits(isSelected ? .isSelected : [])
        }

        private func dayColor(isSelected: Bool, isToday: Bool, isInMonth: Bool) -> Color {
            if isSelected {
                return .white
            }
            if isToday {
                return Theme.accent
            }
            return isInMonth ? .primary : .secondary.opacity(0.6)
        }

        /// Six weeks from the start of the week the month begins in, so the grid never changes
        /// height between months.
        private var days: [Date] {
            let calendar = Self.calendar
            let weekday = calendar.component(.weekday, from: month)
            let leading = (weekday - calendar.firstWeekday + 7) % 7
            guard let start = calendar.date(byAdding: .day, value: -leading, to: month) else {
                return []
            }
            return (0..<42).compactMap { calendar.date(byAdding: .day, value: $0, to: start) }
        }

        private func step(months: Int) {
            if let next = Self.calendar.date(byAdding: .month, value: months, to: month) {
                month = next
            }
        }

        private func move(days: Int) -> KeyPress.Result {
            guard let next = Self.calendar.date(byAdding: .day, value: days, to: selection) else {
                return .ignored
            }
            selection = next
            return .handled
        }

        private static func startOfMonth(_ date: Date) -> Date {
            calendar.dateInterval(of: .month, for: date)?.start ?? date
        }

        /// "Mo" to "Su", or "Su" to "Sa", as the user's locale starts the week.
        private static var weekdaySymbols: [String] {
            let symbols = calendar.shortStandaloneWeekdaySymbols.map { String($0.prefix(2)) }
            let first = calendar.firstWeekday - 1
            return Array(symbols[first...] + symbols[..<first])
        }
    }
#endif
