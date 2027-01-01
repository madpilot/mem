import MemKit
import SwiftUI

/// Quick add: one line of text the parser reads as it's typed, with chips to set or change what
/// it found. Stays open after adding, for the next task.
struct AddTaskView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// Adds sub-tasks of this task, which take its category, instead of tasks of their own.
    var parentId: String? = nil
    /// What a task gets when neither the text nor a chip says otherwise: the list it's added from.
    var preset = AddPreset()
    /// Set when the editor sits in a list rather than a sheet; called to put the row back.
    var close: (() -> Void)? = nil
    /// Set when quick add floats over other apps: called once a task is added, or on Escape, to
    /// put the panel away. A sheet stays open to add another; a panel is there for one task.
    var done: (() -> Void)? = nil
    @State private var text = AttributedString()
    @State private var priority: Int?
    @State private var categoryId: String?
    @State private var doDate = DateChoice.parsed
    @State private var deadline = DateChoice.parsed
    @State private var picking: DateField?
    @State private var notes = ""
    @State private var showsNotes = false
    @State private var reminders: [AppModel.NewReminder] = []
    @State private var addingReminder = false
    @State private var addingLocation = false
    @State private var detent = Self.compact
    @FocusState private var focused: Bool
    @FocusState private var addFocused: Bool

    private static let compact = PresentationDetent.height(150)
    private static let described = PresentationDetent.height(190)

    /// A date from the chips replaces whatever the text says.
    enum DateChoice: Equatable {
        case parsed
        case chosen(TaskDate?)

        func resolve(_ parsed: TaskDate?) -> TaskDate? {
            switch self {
            case .parsed: parsed
            case .chosen(let date): date
            }
        }
    }

    enum DateField: String, Identifiable {
        case doDate = "Do Date"
        case deadline = "Deadline"

        var id: String { rawValue }
    }

    /// Where the editor draws its first line, which differs between UIKit and AppKit.
    #if os(macOS)
        private static let placeholderInset = EdgeInsets(top: 0, leading: 5, bottom: 0, trailing: 0)
    #else
        private static let placeholderInset = EdgeInsets(top: 8, leading: 5, bottom: 0, trailing: 0)
    #endif

    /// In a list, the title matches the rows around it.
    private var titleFont: Font { close == nil ? .title3 : .body }

    private var editorHeight: CGFloat {
        if close != nil {
            // One line of body text, below the editor's top inset.
            return 22 + Self.placeholderInset.top
        }
        return showsNotes ? 44 : 56
    }

    var body: some View {
        let plain = String(text.characters)
        // Empty text still gets a draft, so the chips show the list's category and day and
        // whatever was picked before typing.
        let draft =
            plain.isEmpty ? adjusted(TaskDraft(title: "")) : model.preview(plain).map(adjusted)
        let listed = suggestions(plain)
        let isEmpty = draft?.title.isEmpty ?? plain.trimmingCharacters(in: .whitespaces).isEmpty
        VStack(alignment: .leading, spacing: close == nil ? 10 : 6) {
            if !listed.isEmpty {
                SuggestionList(suggestions: listed) { pick($0, in: plain) }
            }
            TextEditor(text: $text)
                .focused($focused)
                .font(titleFont)
                .scrollContentBackground(.hidden)
                // In a list the text lines up with the titles above, not the editor's inset.
                .padding(.leading, close == nil ? 0 : -Self.placeholderInset.leading)
                .frame(height: editorHeight)
                .overlay(alignment: .topLeading) {
                    if plain.isEmpty {
                        Text(parentId == nil ? "Task name" : "Sub-task name")
                            .font(titleFont)
                            .foregroundStyle(.tertiary)
                            .padding(.top, Self.placeholderInset.top)
                            // The list pulls the editor back by its inset, so the text is at 0.
                            .padding(.leading, close == nil ? Self.placeholderInset.leading : 0)
                            .allowsHitTesting(false)
                    }
                }
                // Caught before the editor inserts a line break. On the Mac the list behind
                // would otherwise see Return too, and open the selected task.
                .onKeyPress(.return) {
                    submit(plain)
                    return .handled
                }
                .onChange(of: plain) { _, latest in
                    // Tab moves on to the add button, as it would from a one-line field; the
                    // editor types it as text first.
                    if latest.contains("\t") {
                        text = AttributedString(latest.replacingOccurrences(of: "\t", with: ""))
                        addFocused = true
                        return
                    }
                    // A break that gets past the key handler, as a software keyboard's Return
                    // or a paste does. A title never needs one.
                    if latest.contains("\n") {
                        let line = latest.replacingOccurrences(of: "\n", with: "")
                        text = AttributedString(line)
                        submit(line)
                    } else {
                        highlight(latest)
                    }
                }
            if showsNotes {
                TextField("Description", text: $notes, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.subheadline)
                    .lineLimit(1...3)
                    .padding(.horizontal, 5)
            }
            HStack(spacing: 8) {
                ScrollViewReader { scroller in
                    ScrollView(.horizontal) {
                        HStack(spacing: 8) {
                            moreMenu(draft)
                            chips(draft)
                        }
                        .padding(.vertical, 2)
                        .menuIndicator(.hidden)
                        #if os(macOS)
                            // A Mac menu draws a bordered pop-up button around its label.
                            .menuStyle(.button)
                            .buttonStyle(.plain)
                        #endif
                    }
                    .scrollIndicators(.hidden)
                    // A chip added from a sheet can land past the edge, so bring it into view.
                    .onChange(of: reminders.last?.id) { _, id in
                        guard let id else { return }
                        withAnimation { scroller.scrollTo(id, anchor: .trailing) }
                    }
                }
                if close == nil {
                    Button(action: save) {
                        Image(systemName: "plus")
                            .font(.title3.weight(.semibold))
                            .frame(width: 36, height: 36)
                    }
                    .buttonStyle(.glassProminent)
                    .buttonBorderShape(.circle)
                    .focusable()
                    .focused($addFocused)
                    .disabled(isEmpty)
                    .accessibilityLabel("Add task")
                }
            }
            // In a list, the buttons get a line of their own so the chips keep their room.
            if let close {
                HStack {
                    Spacer()
                    // Shortcuts, not key handlers, because the list around the editor has its
                    // own Return and Escape, and a Mac delivers a shortcut first.
                    Button("Cancel", action: close)
                        .buttonStyle(.bordered)
                        .keyboardShortcut(.cancelAction)
                    Button("Add task") { submit(plain) }
                        .buttonStyle(.borderedProminent)
                        .keyboardShortcut(.defaultAction)
                        .focusable()
                        .focused($addFocused)
                        .disabled(isEmpty && listed.isEmpty)
                }
            }
        }
        .padding(.horizontal, close == nil ? 16 : 0)
        // Past the checkbox column, so the editor sits where the new row will.
        .padding(.leading, close == nil ? 0 : TaskRow.titleInset)
        .padding(.top, close == nil ? 20 : 4)
        .padding(.bottom, close == nil ? 0 : 4)
        .tint(Theme.accent)
        // A Mac sheet has no swipe down to close it. A Mac text view takes Escape as its cancel
        // command before any key handler sees it, so the Mac listens for that command instead.
        #if os(macOS)
            .onExitCommand(perform: cancel)
        #else
            .onKeyPress(.escape) {
                cancel()
                return .handled
            }
        #endif
        .presentationDetents(
            [Self.compact, Self.described, Self.listing(listed.count)], selection: $detent
        )
        .onChange(of: listed.count, initial: true) { _, count in
            withAnimation { detent = resting(listing: count) }
        }
        .onChange(of: showsNotes) {
            withAnimation { detent = resting(listing: listed.count) }
        }
        .sheet(isPresented: $addingReminder) {
            ReminderSheet(hasDoDate: draft?.doDate != nil, hasDeadline: draft?.deadline != nil) {
                trigger, isPriority in
                reminders.append(.init(trigger: trigger, isPriority: isPriority))
            }
        }
        .sheet(isPresented: $addingLocation) {
            LocationSheet { reminders.append(.init(trigger: $0, isPriority: false)) }
        }
        .presentationDragIndicator(.hidden)
        .onAppear {
            focused = true
            if close != nil {
                model.addingInList = true
            }
            if let day = model.addingDay {
                doDate = .chosen(.floatingDate(date: day))
                model.addingDay = nil
            }
        }
        // Once the list behind has stopped taking focus, which it does as the editor appears.
        .onChange(of: model.addingInList) { _, adding in
            if adding {
                focused = true
            }
        }
        .onDisappear {
            if close != nil {
                model.addingInList = false
            }
        }
        .sheet(item: $picking) { field in
            ScheduleSheet(
                title: field.rawValue,
                date: field == .doDate ? draft?.doDate : draft?.deadline
            ) { date in
                switch field {
                case .doDate: doDate = .chosen(date)
                case .deadline: deadline = .chosen(date)
                }
            }
        }
    }

    /// What the chips don't show: each item adds a field, which then gets a chip of its own.
    private func moreMenu(_ draft: TaskDraft?) -> some View {
        Menu {
            if !showsNotes {
                Button("Description", systemImage: "text.alignleft") { showsNotes = true }
            }
            priorityPicker(draft?.priority ?? 3)
            Button("Reminders", systemImage: "alarm") { addingReminder = true }
            Button("Location", systemImage: "mappin.and.ellipse") { addingLocation = true }
            if draft?.deadline == nil {
                Button("Deadline", systemImage: "flag.checkered") { picking = .deadline }
            }
        } label: {
            Image(systemName: "plus")
                .font(.body.weight(.medium))
                .foregroundStyle(.primary)
                .frame(width: 34, height: 34)
                .overlay(Circle().strokeBorder(.quaternary))
                .contentShape(.circle)
        }
        .tint(.primary)
        .accessibilityLabel("More options")
    }

    private func priorityPicker(_ current: Int) -> some View {
        Picker(selection: Binding(get: { current }, set: { priority = $0 })) {
            ForEach(1...4, id: \.self) { level in
                Label("Priority \(level)", systemImage: "flag.fill")
                    .tint(Priority.color(level))
                    .tag(level)
            }
        } label: {
            Label("Priority", systemImage: "flag")
        }
        .pickerStyle(.menu)
    }

    @ViewBuilder
    private func chips(_ draft: TaskDraft?) -> some View {
        if let parent = parentId.flatMap({ model.task(id: $0) }) {
            ChipLabel(title: parent.title, systemImage: "arrow.turn.left.up", color: nil)
                .accessibilityLabel("Sub-task of \(parent.title)")
        } else {
            categoryChip(draft)
        }
        let dueDate = draft?.doDate
        Chip(
            title: dueDate.map { TaskDateText.describe($0) } ?? "Date", systemImage: "calendar",
            color: dueDate.map { TaskDateText.tone($0).color }
        ) { picking = .doDate }
        // Priority 3 is the default, so only a choice worth seeing gets a chip.
        if let level = draft?.priority, level != 3 {
            Menu {
                priorityPicker(level)
            } label: {
                ChipLabel(
                    title: "Priority \(level)", systemImage: "flag.fill",
                    color: Priority.color(level))
            }
        }
        if let due = draft?.deadline {
            Chip(
                title: TaskDateText.describe(due), systemImage: "flag.checkered",
                color: TaskDateText.tone(due).color
            ) { picking = .deadline }
        }
        ForEach(reminders) { reminder in
            reminderChip(reminder)
                .id(reminder.id)
        }
    }

    private func categoryChip(_ draft: TaskDraft?) -> some View {
        let category = draft?.categoryId.flatMap { model.categories[$0] }
        return Menu {
            Picker("Category", selection: categoryBinding(draft?.categoryId)) {
                ForEach(model.outline) { row in
                    Text(String(repeating: "   ", count: row.depth) + row.category.name)
                        .tag(Optional(row.category.id))
                }
            }
        } label: {
            ChipLabel(
                title: category?.name ?? "Inbox",
                systemImage: category.map { $0.isInbox ? "tray" : "number" } ?? "tray",
                color: nil)
        }
    }

    /// One chip per reminder, so each is seen and can be taken off on its own.
    private func reminderChip(_ reminder: AppModel.NewReminder) -> some View {
        let isLocation: Bool
        if case .location = reminder.trigger {
            isLocation = true
        } else {
            isLocation = false
        }
        return Menu {
            Button("Remove Reminder", systemImage: "trash", role: .destructive) {
                reminders.removeAll { $0.id == reminder.id }
            }
        } label: {
            ChipLabel(
                title: Self.chipTitle(reminder.trigger, model: model),
                systemImage: isLocation ? "mappin.and.ellipse" : "alarm", color: nil)
        }
    }

    /// Shorter than the detail sheet's wording, to fit a chip.
    private static func chipTitle(_ trigger: AlarmItem.Trigger, model: AppModel) -> String {
        if case .location(let placeId, let onArrival) = trigger,
            let place = model.places.first(where: { $0.id == placeId })
        {
            return "\(onArrival ? "Arriving" : "Leaving"): \(place.name)"
        }
        return model.describe(trigger)
    }

    /// The `#` word being typed at the end of the text, without its `#`. Category names can have
    /// spaces, so the word runs to the end.
    private func categoryQuery(_ plain: String) -> Substring? {
        guard let hash = plain.lastIndex(of: "#") else { return nil }
        if hash > plain.startIndex, !plain[plain.index(before: hash)].isWhitespace {
            return nil
        }
        return plain[plain.index(after: hash)...]
    }

    /// What the word being typed could become: a priority after `!!`, or a category after `#`.
    private func suggestions(_ plain: String) -> [Suggestion] {
        if plain.hasSuffix("!!") {
            let start = plain.index(plain.endIndex, offsetBy: -2)
            if start == plain.startIndex || plain[plain.index(before: start)].isWhitespace {
                return (1...4).map { level in
                    Suggestion(
                        id: "p\(level)", title: "Priority \(level)",
                        icon: level == 4 ? "flag" : "flag.fill", color: Priority.color(level),
                        depth: 0, from: start, completion: "!!\(level) ")
                }
            }
        }
        // A sub-task's category is its parent's, so there's none to pick.
        guard parentId == nil, let query = categoryQuery(plain),
            let hash = plain.lastIndex(of: "#")
        else {
            return []
        }
        // A finished name followed by a space matches nothing, which closes the list.
        return model.outline
            .filter { query.isEmpty || $0.category.name.lowercased().hasPrefix(query.lowercased()) }
            .map { row in
                Suggestion(
                    id: row.id, title: row.category.name,
                    icon: row.category.isInbox ? "tray" : "number", color: nil, depth: row.depth,
                    from: hash, completion: "#\(row.category.name) ")
            }
    }

    /// Completes the word being typed, for the parser to read.
    private func pick(_ suggestion: Suggestion, in plain: String) {
        let completed = String(plain[..<suggestion.from]) + suggestion.completion
        // The text now says it, so it wins over an earlier chip choice.
        categoryId = nil
        priority = nil
        text = AttributedString(completed)
        highlight(completed)
    }

    /// Tall enough for `count` suggestions above the text, up to where a long list scrolls.
    private static func listing(_ count: Int) -> PresentationDetent {
        .height(min(460, 170 + CGFloat(count) * 46))
    }

    private func resting(listing count: Int) -> PresentationDetent {
        if count > 0 {
            return Self.listing(count)
        }
        return showsNotes ? Self.described : Self.compact
    }

    private func categoryBinding(_ current: String?) -> Binding<String?> {
        Binding(get: { current }, set: { categoryId = $0 })
    }

    private func adjusted(_ draft: TaskDraft) -> TaskDraft {
        var draft = draft
        if let priority {
            draft.priority = priority
        }
        if let categoryId {
            draft.categoryId = categoryId
        } else if draft.categoryId == nil {
            draft.categoryId = preset.categoryId
        }
        if doDate == .parsed, draft.doDate == nil, let day = preset.day {
            draft.doDate = .floatingDate(date: day)
        }
        draft.doDate = doDate.resolve(draft.doDate)
        draft.deadline = deadline.resolve(draft.deadline)
        return draft
    }

    /// Tints the tokens the parser recognised, so you can see what it will take out of the title.
    private func highlight(_ plain: String) {
        var styled = AttributedString(plain)
        for match in model.preview(plain)?.matches ?? [] {
            guard let range = match.range(in: plain), let styledRange = Range(range, in: styled)
            else { continue }
            // Colour and weight only: a background fills the whole line height as a hard
            // block, and a text field can't round it.
            styled[styledRange].foregroundColor = Theme.accent
            styled[styledRange].font = titleFont.weight(.semibold)
        }
        // Setting the same text again would move the cursor to the end on every keystroke.
        if styled != text {
            text = styled
        }
    }

    /// Return: takes the top suggestion while any are listed, or adds the task.
    private func submit(_ line: String) {
        if let first = suggestions(line).first {
            pick(first, in: line)
        } else {
            save()
        }
    }

    private func cancel() {
        if let close {
            close()
        } else if let done {
            done()
        } else {
            dismiss()
        }
    }

    private func save() {
        let plain = String(text.characters).trimmingCharacters(in: .whitespaces)
        guard !plain.isEmpty else { return }
        model.add(
            plain, notes: notes, reminders: reminders, parentId: parentId, adjust: adjusted)
        reset()
        // Ready for the next task, even when the add button had the keys.
        focused = true
        done?()
    }

    private func reset() {
        text = AttributedString()
        priority = nil
        categoryId = nil
        doDate = .parsed
        deadline = .parsed
        notes = ""
        showsNotes = false
        reminders = []
    }
}

#if os(macOS)
    /// Quick add on its own, for the panel the Mac's global shortcut opens.
    public struct QuickAddPanelView: View {
        let done: () -> Void

        public init(done: @escaping () -> Void) {
            self.done = done
        }

        public var body: some View {
            AddTaskView(done: done)
                .padding(.bottom, 16)
                .frame(width: 560)
        }
    }
#endif

/// The list quick add was opened from, which fills in what the task doesn't say.
struct AddPreset {
    var categoryId: String?
    /// A `YYYY-MM-DD` do date.
    var day: String?
}

/// One way to complete the word being typed.
private struct Suggestion: Identifiable {
    var id: String
    var title: String
    var icon: String
    var color: Color?
    /// How far to indent it, for a category under another.
    var depth: Int
    /// Where the word being replaced starts.
    var from: String.Index
    var completion: String
}

/// What the word being typed could become, top choice first.
private struct SuggestionList: View {
    let suggestions: [Suggestion]
    let onPick: (Suggestion) -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 2) {
                ForEach(suggestions) { suggestion in
                    Button {
                        onPick(suggestion)
                    } label: {
                        HStack(spacing: 14) {
                            Image(systemName: suggestion.icon)
                                .foregroundStyle(suggestion.color ?? .secondary)
                                .frame(width: 24)
                            Text(suggestion.title)
                                .multilineTextAlignment(.leading)
                            Spacer(minLength: 0)
                        }
                        .padding(.leading, CGFloat(suggestion.depth) * 24)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 11)
                        .background(
                            suggestion.id == suggestions.first?.id
                                ? Color.highlightFill : .clear,
                            in: .capsule
                        )
                        .contentShape(.capsule)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .scrollIndicators(.hidden)
        .defaultScrollAnchor(.top)
    }
}

private struct Chip: View {
    let title: String
    let systemImage: String
    let color: Color?
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ChipLabel(title: title, systemImage: systemImage, color: color)
        }
        .buttonStyle(.plain)
    }
}

private struct ChipLabel: View {
    let title: String
    let systemImage: String
    let color: Color?

    var body: some View {
        Label(title, systemImage: systemImage)
            .labelStyle(CompactLabelStyle())
            .lineLimit(1)
            .frame(maxWidth: 240)
            .font(.subheadline)
            .foregroundStyle(color ?? .secondary)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .overlay(Capsule().strokeBorder(.quaternary))
    }
}

#if DEBUG
    #Preview {
        Color.clear.sheet(isPresented: .constant(true)) {
            AddTaskView()
        }
        .environment(AppModel.demo())
    }
#endif
