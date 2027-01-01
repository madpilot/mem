import MemKit
import SwiftUI

/// What the sidebar can show in the main column.
enum SidebarItem: Hashable {
    case inbox
    case today
    case upcoming
    case category(String)
}

/// A sidebar beside the list, for a wide window: the Mac, and an iPad with room.
struct SplitLayout: View {
    @Environment(AppModel.self) private var model
    @State private var selection: SidebarItem? = .today
    @State private var query = ""
    @State private var showsCategories = true
    #if os(iOS)
        @State private var showsSettings = false
    #endif

    var body: some View {
        NavigationSplitView {
            sidebar
        } detail: {
            NavigationStack {
                detail
                    .environment(\.showsAddRow, true)
            }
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
        }
        .searchable(text: $query, placement: .toolbar, prompt: "Tasks and notes")
        .tint(Theme.accent)
        .overlay(alignment: .bottom) {
            if let notice = model.notice {
                NoticeBanner(text: notice)
                    .frame(maxWidth: 480)
                    .padding(.bottom, 20)
            }
        }
    }

    private var sidebar: some View {
        List(selection: $selection) {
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
            switch selection ?? .today {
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

    /// The calendar icon with today's date on it, as on the Calendar app's icon.
    private var todayIcon: String {
        "\(Calendar.current.component(.day, from: Date())).calendar"
    }
}
