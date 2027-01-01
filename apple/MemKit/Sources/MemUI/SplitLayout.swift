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
}

/// A sidebar beside the list, for a wide window: the Mac, and an iPad with room.
struct SplitLayout: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var showsCategories = true
    @State private var showsArchived = false
    @State private var isSearching = false
    @FocusState private var isListFocused: Bool
    #if os(iOS)
        @State private var showsSettings = false
    #endif

    var body: some View {
        NavigationSplitView {
            sidebar
        } detail: {
            NavigationStack {
                detail
                    .environment(\.isInSplitLayout, true)
            }
            // Not while an editor is open in the list, or the list keeps the cursor from it.
            .focusable(!model.addingInList)
            .focusEffectDisabled()
            .focused($isListFocused)
            // As in Mail, the keys start with the list, so the arrows work at once.
            .defaultFocus($isListFocused, true)
            .onKeyPress(keys: [.upArrow, .downArrow, .return, .escape, .delete]) { press in
                keyPress(press.key)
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
        .onChange(of: model.searchRequests) { isSearching = true }
        // A click on a row, or an arrow key, leaves the keys with the list, not a text field.
        .onChange(of: model.editing?.id) { isListFocused = true }
        .onChange(of: model.selection) { isListFocused = true }
        .onChange(of: model.addingInList) { _, adding in isListFocused = !adding }
        .confirmationDialog(
            deleteTitle, isPresented: Bindable(model).confirmingDelete, titleVisibility: .visible
        ) {
            Button("Delete", role: .destructive) { model.deleteSelected() }
        }
        .sheet(item: Bindable(model).choosing) { chooser in
            ChooserSheet(chooser: chooser)
        }
        .tint(Theme.accent)
        .overlay(alignment: .bottom) {
            Banners()
                .frame(maxWidth: 480)
                .padding(.bottom, 20)
        }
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
                Label("Today", systemImage: todayIcon)
                    .badge(model.today.count)
                    .tag(SidebarItem.today)
                Label("Upcoming", systemImage: "calendar")
                    .tag(SidebarItem.upcoming)
            }
            Section(isExpanded: $showsCategories) {
                CategoryRows(isCompact: true) { SidebarItem.category($0) }
            } header: {
                HStack {
                    Text("My Categories")
                    Spacer()
                    Button("Add Category", systemImage: "plus") {
                        model.categoryDraft = CategoryDraft(parentId: nil)
                    }
                    .labelStyle(.iconOnly)
                    .buttonStyle(.borderless)
                    #if os(macOS)
                        // A Mac sidebar header runs past its rows' trailing inset, so without
                        // this the button sits beyond the counts and chevrons below it.
                        .padding(.trailing, 12)
                    #endif
                }
            }
            if !model.archivedCategories.isEmpty {
                Section("Archived", isExpanded: $showsArchived) {
                    ArchivedCategoryRows(isCompact: true) { SidebarItem.category($0) }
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
    private func keyPress(_ key: KeyEquivalent) -> KeyPress.Result {
        // Its Return, Escape and Delete belong to the editor's text while one is open. A Mac
        // delivers them here first, and the focus state can't tell the editor has the cursor.
        guard !model.addingInList else { return .ignored }
        switch key {
        case .upArrow:
            model.step(-1)
        case .downArrow:
            model.step(1)
        case .return:
            model.openAnchor()
        case .escape:
            guard model.selection != nil || model.editing != nil else { return .ignored }
            model.deselect()
        case .delete:
            guard !model.targetTaskIds.isEmpty else { return .ignored }
            model.confirmingDelete = true
        default:
            return .ignored
        }
        return .handled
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
