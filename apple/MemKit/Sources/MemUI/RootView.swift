import MemKit
import SwiftUI

/// The app's top level: sign-in, or the signed-in layout.
public struct RootView: View {
    @Environment(AppModel.self) private var model

    public init() {}

    public var body: some View {
        Group {
            switch model.phase {
            case .signedOut:
                SignInView()
            case .signedIn:
                SignedInView()
            }
        }
        .onOpenURL { url in
            // The widget's add button. Sign-in callbacks share the scheme but come back through
            // the web authentication session, never here.
            if url.host() == "add", model.phase == .signedIn {
                model.adding = true
            }
        }
    }
}

/// The signed-in app: the tabs where the window is narrow, as on the iPhone, and the split
/// layout where there's room, as on the Mac and a wide iPad. What either can present, such as
/// quick add, is attached here so both get it. Each shows a task its own way: the tabs in a
/// sheet, the split layout in an inspector.
private struct SignedInView: View {
    @Environment(AppModel.self) private var model
    #if os(iOS)
        @Environment(\.horizontalSizeClass) private var sizeClass
    #endif

    var body: some View {
        layout
            .categoryPrompts(model)
            .sheet(
                isPresented: Bindable(model).adding,
                onDismiss: {
                    model.addingPreset = AddPreset()
                    if let id = model.openAfterAdding {
                        model.openAfterAdding = nil
                        model.editing = .init(id: id)
                    }
                }
            ) {
                AddTaskView(preset: model.addingPreset)
            }
            .onAppear {
                #if os(iOS)
                    ToastWindow.install(model: model)
                #endif
            }
            .sheet(item: Bindable(model).customSnooze) { snooze in
                SnoozeView(alarmId: snooze.id)
            }
            .alert(
                "You're in \(TimeZoneText.city(model.suggestedTimeZone))",
                isPresented: Binding(
                    get: { model.suggestedTimeZone != nil },
                    set: { if !$0 { model.declineSuggestedTimeZone() } }),
                presenting: model.suggestedTimeZone
            ) { zone in
                Button("Switch to \(TimeZoneText.city(zone)) Time") { model.chooseTimeZone(zone) }
                Button("Keep \(TimeZoneText.city(model.timeZone)) Time", role: .cancel) {
                    model.declineSuggestedTimeZone()
                }
            } message: { _ in
                Text(
                    "mem is set to \(TimeZoneText.city(model.timeZone)) time. Switching moves Today to the new zone, and tasks and reminders with a time, such as 9 AM, follow you."
                )
            }
    }

    @ViewBuilder
    private var layout: some View {
        #if os(macOS)
            SplitLayout()
        #else
            // Follows the window, not the device: an iPad in Slide Over or a narrow Split View
            // gets the tabs, and switches live as the window is resized.
            if sizeClass == .regular {
                SplitLayout()
            } else {
                TabLayout()
            }
        #endif
    }
}

/// Four tabs and a floating add button, for a narrow window.
private struct TabLayout: View {
    @Environment(AppModel.self) private var model
    @State private var tab = RootTab.today
    /// The categories pushed in Browse, the one showing last.
    @State private var browsePath: [String] = []

    /// The calendar icon with today's date on it, as on the Calendar app's icon.
    private var todayIcon: String {
        "\(Calendar.current.component(.day, from: Date())).calendar"
    }

    /// Fills in what the split layout's "Add task" row would for the list showing, as the tabs
    /// have the floating button instead of the row.
    private var addPreset: AddPreset {
        switch tab {
        case .today:
            AddPreset(day: Today.localDate(of: Date(), in: .current))
        case .browse:
            AddPreset(categoryId: browsePath.last)
        case .inbox, .upcoming:
            AddPreset()
        }
    }

    var body: some View {
        TabView(selection: $tab) {
            Tab("Inbox", systemImage: "tray", value: RootTab.inbox) {
                NavigationStack { InboxView() }
            }
            .badge(model.inbox.count)
            Tab("Today", systemImage: todayIcon, value: RootTab.today) {
                NavigationStack { TodayView() }
            }
            Tab("Upcoming", systemImage: "calendar", value: RootTab.upcoming) {
                NavigationStack { UpcomingView() }
            }
            Tab("Browse", systemImage: "square.stack", value: RootTab.browse) {
                NavigationStack(path: $browsePath) { BrowseView() }
            }
        }
        .tint(Theme.accent)
        .sheet(item: Bindable(model).editing) { editing in
            TaskDetailView(taskId: editing.id)
        }
        // Room to scroll the last row out from under the add button.
        .contentMargins(.bottom, 72, for: .scrollContent)
        // An overlay, not a safe-area inset: the floating tab bar isn't part of the TabView's
        // safe area, so an inset lands on top of it.
        .overlay(alignment: .bottom) {
            Banners()
                .padding(.bottom, 140)
        }
        .overlay(alignment: .bottomTrailing) {
            if model.selection == nil {
                Button {
                    model.addingPreset = addPreset
                    model.adding = true
                } label: {
                    Image(systemName: "plus")
                        .font(.title2.weight(.semibold))
                        .frame(width: 56, height: 56)
                }
                .buttonStyle(.glassProminent)
                .tint(Theme.accent)
                .clipShape(Circle())
                .padding(.trailing, 20)
                .padding(.bottom, 72)
                .accessibilityLabel("Add task")
            }
        }
    }
}

enum RootTab: Hashable {
    case inbox
    case today
    case upcoming
    case browse
}

/// The notice and the Undo banner, stacked, for the bottom of either layout.
struct Banners: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(spacing: 8) {
            if let notice = model.notice {
                NoticeBanner(text: notice)
            }
            if let offer = model.undoOffer {
                UndoBanner(offer: offer)
            }
        }
        .animation(.spring(duration: 0.3), value: model.undoOffer)
    }
}

/// "Task deleted" or "3 tasks rescheduled" with an Undo button, gone after a few seconds.
struct UndoBanner: View {
    @Environment(AppModel.self) private var model
    let offer: AppModel.UndoOffer

    var body: some View {
        HStack {
            Text(offer.message)
                .font(.footnote)
            Spacer()
            Button("Undo", action: model.undo)
                .font(.footnote.weight(.semibold))
                .tint(Theme.accent)
        }
        .padding(12)
        .background(.thinMaterial, in: .rect(cornerRadius: 12))
        .padding(.horizontal)
        .transition(.move(edge: .bottom).combined(with: .opacity))
        .task(id: offer.id) {
            try? await Task.sleep(for: .seconds(AppModel.undoWindow))
            if model.undoOffer == offer {
                model.undoOffer = nil
            }
        }
    }
}

struct NoticeBanner: View {
    @Environment(AppModel.self) private var model
    let text: String

    var body: some View {
        HStack {
            Text(text)
                .font(.footnote)
            Spacer()
            Button("Dismiss", systemImage: "xmark") { model.notice = nil }
                .labelStyle(.iconOnly)
        }
        .padding(12)
        .background(.thinMaterial, in: .rect(cornerRadius: 12))
        .padding(.horizontal)
    }
}

/// Picks a time to snooze an alarm until, for the notification's "Snooze Until…" action.
struct SnoozeView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let alarmId: String
    @State private var until = Date().addingTimeInterval(60 * 60)

    var body: some View {
        NavigationStack {
            Form {
                DatePicker("Remind me at", selection: $until, in: Date()...)
                    .datePickerStyle(.graphical)
            }
            .formStyle(.grouped)
            .navigationTitle("Snooze")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", role: .cancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Snooze", role: .confirm) {
                        model.snooze(alarmId: alarmId, until: until)
                        dismiss()
                    }
                }
            }
        }
        .macSheetSize(width: 380, height: 460)
    }
}
