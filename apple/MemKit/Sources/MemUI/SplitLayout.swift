import MemKit
import SwiftUI

/// What the sidebar can show in the main column.
enum SidebarItem: Hashable {
    case inbox
    case today
    case upcoming
    case category(String)
}

extension EnvironmentValues {
    /// The list is in the split layout: it ends in an "Add task" row, picks tasks as the Mac
    /// does, and shows the bulk actions in the toolbar.
    @Entry var isInSplitLayout = false
    /// The task page is beside the list rather than over it.
    @Entry var isInInspector = false
    /// The focus that gives the split layout's list its keys. A Mac's list holds it itself.
    @Entry var listFocus: FocusState<Bool>.Binding? = nil
}

/// A sidebar beside the list, for a wide window: the Mac, and an iPad with room.
struct SplitLayout: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var showsCategories = true
    @State private var showsArchived = false
    @State private var isSearching = false
    @State private var columns = NavigationSplitViewVisibility.automatic
    @State private var shortcuts = ListShortcuts()
    @FocusState private var isListFocused: Bool
    @Environment(\.undoManager) private var undoManager
    // Shared with the lists, which hide a parent's sub-tasks from the same setting.
    @AppStorage("collapsedTasks") private var collapsedIds = ""
    #if os(iOS)
        @State private var showsSettings = false
    #endif

    var body: some View {
        NavigationSplitView(columnVisibility: $columns) {
            sidebar
        } detail: {
            NavigationStack {
                detail
                    .environment(\.isInSplitLayout, true)
                    .environment(\.listFocus, $isListFocused)
            }
            .listKeyFocus(isEnabled: !model.addingInList, $isListFocused)
            // As in Mail, the keys start with the list, so the arrows work at once.
            .defaultFocus($isListFocused, true)
            .onKeyPress(phases: [.down, .repeat]) { press in
                keyPress(press)
            }
        }
        .searchable(
            text: $query, isPresented: $isSearching, placement: .toolbar, prompt: "Tasks and notes"
        )
        // On the split view, not the detail column: there, an iPad loses its large titles.
        // After the search field, which would otherwise show in the inspector too.
        .inspector(
            isPresented: Binding(
                get: { model.editing != nil },
                set: { if !$0 { model.editing = nil } })
        ) {
            if let editing = model.editing {
                // A new page per task: the page saves its text as it goes away, and loads
                // the next task's as it appears.
                TaskDetailView(taskId: editing.id)
                    .id(editing.id)
                    .environment(\.isInInspector, true)
                    .inspectorColumnWidth(min: 320, ideal: 380, max: 520)
            }
        }
        // The banner's change goes on the window's undo stack too, so Command-Z and Edit > Undo
        // take it back. A key handler can't: the Edit menu takes Command-Z first.
        .onChange(of: model.undoOffer) { _, offer in
            undoManager?.removeAllActions(withTarget: model)
            if offer != nil {
                undoManager?.registerUndo(withTarget: model) { $0.undo() }
            }
        }
        .onChange(of: model.searchRequests) { isSearching = true }
        // Escape leaves search with the keys nowhere; they go back to the list.
        .onChange(of: isSearching) { _, searching in
            if !searching {
                isListFocused = true
            }
        }
        // A click on a row, or an arrow key, leaves the keys with the list, not a text field.
        .onChange(of: model.editing?.id) { isListFocused = true }
        .onChange(of: model.selection) { isListFocused = true }
        .onChange(of: model.sidebarItem) { focusList() }
        .onChange(of: model.addingInList) { _, adding in isListFocused = !adding }
        .confirmationDialog(
            deleteTitle, isPresented: Bindable(model).confirmingDelete, titleVisibility: .visible
        ) {
            Button("Delete", role: .destructive) { model.deleteSelected() }
        }
        .sheet(item: Bindable(model).choosing) { chooser in
            if chooser == .doDate {
                ScheduleSheet(title: "Do Date", date: doDateToChange) { date in
                    model.editSelected(.doDate(date))
                }
            } else {
                ChooserSheet(chooser: chooser)
            }
        }
        .sheet(isPresented: Bindable(model).showingShortcuts) {
            KeyboardShortcutsView()
        }
        .tint(Theme.accent)
        .overlay(alignment: .bottom) {
            Banners()
                .frame(maxWidth: 480)
                .padding(.bottom, 20)
        }
    }

    /// Gives the keys back to the list from the sidebar, where its shortcuts don't reach and its
    /// type-to-select would take G as a jump to a category starting with G. The focus state
    /// still reads true, so it's cleared first, or setting it would change nothing.
    private func focusList() {
        isListFocused = false
        Task { isListFocused = true }
    }

    private var sidebar: some View {
        List(
            selection: Binding(
                get: { model.sidebarItem },
                set: { item in if let item { model.sidebarItem = item } })
        ) {
            Section {
                Button {
                    model.adding = true
                } label: {
                    Label("Add task", systemImage: "plus.circle.fill")
                        .foregroundStyle(Theme.accent)
                        .fontWeight(.medium)
                }
                .buttonStyle(.plain)
                Label("Inbox", systemImage: "tray")
                    .badge(model.inbox.count)
                    .tag(SidebarItem.inbox)
                    .focusesListOnClick(focusList)
                Label("Today", systemImage: todayIcon)
                    .badge(model.today.count)
                    .tag(SidebarItem.today)
                    .focusesListOnClick(focusList)
                Label("Upcoming", systemImage: "calendar")
                    .tag(SidebarItem.upcoming)
                    .focusesListOnClick(focusList)
            }
            // Shown and hidden by hand, not with Section(isExpanded:), whose chevron is smaller,
            // greyer and further right than the categories' own.
            Section {
                if showsCategories {
                    CategoryRows(isCompact: true) { SidebarItem.category($0) }
                        .focusesListOnClick(focusList)
                }
            } header: {
                SidebarSectionHeader(title: "Categories", isExpanded: $showsCategories) {
                    model.categoryDraft = CategoryDraft(parentId: nil)
                }
            }
            if !model.archivedCategories.isEmpty {
                Section {
                    if showsArchived {
                        ArchivedCategoryRows(isCompact: true) { SidebarItem.category($0) }
                            .focusesListOnClick(focusList)
                    }
                } header: {
                    SidebarSectionHeader(title: "Archived", isExpanded: $showsArchived)
                }
            }
        }
        .listStyle(.sidebar)
        .navigationSplitViewColumnWidth(min: 220, ideal: 260, max: 360)
        #if os(iOS)
            // The Mac has a Settings window instead.
            .toolbar {
                ToolbarItem(placement: .bottomBar) {
                    Button("Settings", systemImage: "gearshape") { showsSettings = true }
                }
            }
            .sheet(isPresented: $showsSettings) {
                NavigationStack { SettingsView() }
            }
        #endif
    }

    @ViewBuilder
    private var detail: some View {
        if !query.trimmingCharacters(in: .whitespaces).isEmpty {
            SearchResults(query: query)
                .navigationTitle("Search")
        } else {
            switch model.sidebarItem {
            case .inbox:
                InboxView()
            case .today:
                TodayView()
            case .upcoming:
                UpcomingView()
            case .category(let id):
                if let category = model.categories[id] {
                    CategoryTasksView(category: category)
                } else {
                    ContentUnavailableView("Category deleted", systemImage: "number")
                }
            }
        }
    }

    /// The list's keys. A text field that has the cursor handles these first, so typing in the
    /// inline add row or the search field isn't taken over.
    private func keyPress(_ press: KeyPress) -> KeyPress.Result {
        // Its Return, Escape and Delete belong to the editor's text while one is open. A Mac
        // delivers them here first, and the focus state can't tell the editor has the cursor.
        guard !model.addingInList, let key = Self.key(press) else { return .ignored }
        guard let command = shortcuts.command(for: key, modifiers: Self.modifiers(press)) else {
            return .ignored
        }
        // A held key moves through the list, but doesn't complete a task over and over.
        if press.phase == .repeat {
            switch command {
            case .step, .extend, .first, .last: break
            default: return .handled
            }
        }
        return perform(command) ? .handled : .ignored
    }

    /// Carries out a key's command. False when it has nothing to act on, so the key goes on to
    /// the window.
    private func perform(_ command: ListShortcuts.Command) -> Bool {
        let hasTargets = !model.targetTaskIds.isEmpty
        switch command {
        case .step(let offset):
            model.step(offset)
        case .extend(let offset):
            model.extend(offset)
        case .first:
            guard let first = model.visibleOrder.first else { return false }
            model.click(first, .plain)
        case .last:
            guard let last = model.visibleOrder.last else { return false }
            model.click(last, .plain)
        case .open:
            model.openAnchor()
        case .back:
            guard model.selection != nil || model.editing != nil else { return false }
            model.deselect()
        case .delete:
            guard hasTargets else { return false }
            model.confirmingDelete = true
        case .complete:
            guard hasTargets else { return false }
            model.toggleTargets()
        case .togglePicked:
            model.togglePickedAtAnchor()
        case .schedule:
            guard hasTargets else { return false }
            model.choosing = .doDate
        case .clearDoDate:
            guard hasTargets else { return false }
            model.editSelected(.doDate(nil))
        case .priority(let level):
            guard hasTargets else { return false }
            model.editSelected(.priority(level))
        case .choosePriority:
            guard hasTargets else { return false }
            model.choosing = .priority
        case .move:
            guard hasTargets else { return false }
            model.choosing = .category
        case .toggleSubTasks:
            return toggleSubTasks()
        case .addInList:
            model.addInListRequests += 1
        case .quickAdd:
            model.adding = true
        case .search:
            isSearching = true
        case .toggleSidebar:
            withAnimation { columns = columns == .detailOnly ? .all : .detailOnly }
        case .go(let destination):
            switch destination {
            case .inbox: model.sidebarItem = .inbox
            case .today: model.sidebarItem = .today
            case .upcoming: model.sidebarItem = .upcoming
            }
        case .week(let weeks):
            guard model.sidebarItem == .upcoming else { return false }
            model.weekStep = AppModel.WeekStep(weeks: weeks)
        case .showShortcuts:
            model.showingShortcuts = true
        case .awaitDestination:
            break
        }
        return true
    }

    private func toggleSubTasks() -> Bool {
        guard let id = model.selectionAnchor ?? model.editing?.id,
            !model.subTasks(of: id).isEmpty
        else { return false }
        var ids = Set(collapsedIds.split(separator: ",").map(String.init))
        if ids.contains(id) {
            ids.remove(id)
        } else {
            ids.insert(id)
        }
        collapsedIds = ids.sorted().joined(separator: ",")
        return true
    }

    private static func key(_ press: KeyPress) -> ListShortcuts.Key? {
        switch press.key {
        case .upArrow: return .up
        case .downArrow: return .down
        case .leftArrow: return .left
        case .rightArrow: return .right
        case .return: return .return
        case .escape: return .escape
        // A Mac's Delete key types U+007F, not the U+0008 SwiftUI names delete.
        case .delete, KeyEquivalent("\u{7F}"): return .delete
        default: return press.characters.first.map(ListShortcuts.Key.character)
        }
    }

    private static func modifiers(_ press: KeyPress) -> ListShortcuts.Modifiers {
        var modifiers = ListShortcuts.Modifiers()
        if press.modifiers.contains(.shift) { modifiers.insert(.shift) }
        if press.modifiers.contains(.command) { modifiers.insert(.command) }
        if press.modifiers.contains(.option) { modifiers.insert(.option) }
        if press.modifiers.contains(.control) { modifiers.insert(.control) }
        return modifiers
    }

    /// The do date the sheet starts on: the task's own when there's one, or none for several.
    private var doDateToChange: TaskDate? {
        let ids = model.targetTaskIds
        guard ids.count == 1 else { return nil }
        return model.task(id: ids[0])?.doDate
    }

    private var deleteTitle: String {
        let count = model.targetTaskIds.count
        return count == 1 ? "Delete 1 task?" : "Delete \(count) tasks?"
    }

    /// The calendar icon with today's date on it, as on the Calendar app's icon.
    private var todayIcon: String {
        "\(Calendar.current.component(.day, from: Date())).calendar"
    }
}

/// A sidebar section's title, with the chevron that hides its rows and, where there is one, a
/// button to add to it, which a Mac shows only under the pointer, to keep the sidebar quiet.
private struct SidebarSectionHeader: View {
    let title: String
    @Binding var isExpanded: Bool
    var onAdd: (() -> Void)? = nil

    var body: some View {
        HStack(spacing: 8) {
            Text(title)
            Spacer()
            if let onAdd {
                Button("Add Category", systemImage: "plus", action: onAdd)
                    .labelStyle(.iconOnly)
                    .buttonStyle(.borderless)
            }
            DisclosureChevron(
                isCollapsed: !isExpanded, label: isExpanded ? "Hide \(title)" : "Show \(title)"
            ) {
                withAnimation { isExpanded.toggle() }
            }
        }
        #if os(macOS)
            // A Mac sidebar header runs past its rows' trailing inset, so without this the
            // buttons sit beyond the counts and chevrons below them.
            .padding(.trailing, 14)
        #endif
    }
}

/// A category or priority for the picked tasks, for the Move To and Priority commands, which
/// can't open a menu from the keyboard.
private struct ChooserSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let chooser: AppModel.TaskChooser

    var body: some View {
        NavigationStack {
            List {
                switch chooser {
                case .category:
                    ForEach(model.outline) { row in
                        choice(
                            row.category.name,
                            systemImage: row.category.isInbox ? "tray" : "number",
                            edit: .category(row.category.id)
                        )
                        .padding(.leading, CGFloat(row.depth) * 18)
                    }
                case .priority:
                    ForEach(1...4, id: \.self) { level in
                        choice(
                            "Priority \(level)", systemImage: "flag.fill", edit: .priority(level)
                        )
                        .foregroundStyle(Priority.color(level))
                    }
                // The split layout shows the date picker for this one instead.
                case .doDate:
                    EmptyView()
                }
            }
            .navigationTitle(chooser == .category ? "Move To" : "Priority")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", role: .cancel) { dismiss() }
                }
            }
        }
        .frame(minWidth: 320, minHeight: 360)
    }

    private func choice(_ title: String, systemImage: String, edit: TaskEdit) -> some View {
        Button {
            model.editSelected(edit)
            dismiss()
        } label: {
            Label(title, systemImage: systemImage)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }
}

extension View {
    /// A click on the Mac sidebar's row for the page already showing doesn't change the selection,
    /// so nothing else would take the keys back from the sidebar. Alongside the row's own click,
    /// so selecting and dragging still work, and run on mouse-up, after the sidebar has taken the
    /// keys on mouse-down. Neither making the sidebar unfocusable nor refocusing from the
    /// selection binding helped: the binding isn't set again for the same row.
    fileprivate func focusesListOnClick(_ focusList: @escaping () -> Void) -> some View {
        #if os(macOS)
            frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(.rect)
                .simultaneousGesture(TapGesture().onEnded(focusList))
        #else
            self
        #endif
    }

    /// Where the split layout's list takes the keys. A Mac's TaskList is focusable itself, and a
    /// focusable view around it would take the mouse-down its rows' drags start from. An iPad's
    /// list isn't, so the column around it is made focusable instead.
    fileprivate func listKeyFocus(isEnabled: Bool, _ focus: FocusState<Bool>.Binding) -> some View {
        #if os(macOS)
            self
        #else
            // Not while an editor is open in the list, or the list keeps the cursor from it.
            focusable(isEnabled)
                .focusEffectDisabled()
                .focused(focus)
        #endif
    }
}
