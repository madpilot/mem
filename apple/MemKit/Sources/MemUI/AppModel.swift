import AuthenticationServices
import Foundation
import MemKit
import Observation
import WidgetKit

#if os(iOS)
    import UIKit
#endif

/// The app's state: who's signed in, the local store, and what the screens show.
@MainActor
@Observable
public final class AppModel {
    /// Opens a browser sign-in at a URL and returns the URL it redirected to.
    typealias Authenticate = (URL) async throws -> URL

    enum Phase: Equatable {
        case signedOut
        case signedIn
    }

    private(set) var phase: Phase
    private(set) var today: [TodayEntry] = []
    /// The categories the active focus profile leaves showing, in tree order.
    private(set) var outline: [OutlineRow] = []
    /// Every category, hidden or not, for choosing what a focus profile hides.
    private(set) var fullOutline: [OutlineRow] = []
    /// What the active focus profile hides. Applied to every list, search and the alarms.
    private(set) var focus = Focus.none
    private(set) var focusProfiles: [FocusProfileItem] = []
    private(set) var inbox: [NestedTask] = []
    private(set) var upcoming: [UpcomingDay] = []
    /// Every task, done or not, for nesting sub-tasks in the lists without a read per list.
    private(set) var allTasks: [TaskItem] = []
    /// Open tasks in each category, by category ID.
    private(set) var counts: [String: Int] = [:]
    private(set) var alarmedTaskIds: Set<String> = []
    /// Saved places for location reminders, by name.
    private(set) var places: [PlaceItem] = []
    private(set) var isSyncing = false
    /// Why the last sync failed, or `nil` if it worked.
    private(set) var syncError: String?
    /// Something the user should know about, such as the server being unreachable.
    var notice: String?
    /// The last delete, while it can still be undone.
    var undoOffer: UndoOffer?

    /// A delete shown in a banner with an Undo button.
    struct UndoOffer: Identifiable, Equatable {
        let id = UUID()
        let message: String
        let change: UndoableChange
    }

    /// How long the Undo button shows. The delete syncs a little later, so a tap at the last
    /// moment still lands before the server has it.
    static let undoWindow: TimeInterval = 5
    private static let undoGrace: TimeInterval = 3
    /// The alarm whose notification asked for a custom snooze time.
    var customSnooze: CustomSnooze?

    struct CustomSnooze: Identifiable {
        var id: String
    }

    /// Quick add is open.
    var adding = false
    /// What the quick add sheet fills in for the list it was opened from.
    var addingPreset = AddPreset()
    /// Quick add is open in place of a list's "Add task" row, where the list's own keys must
    /// leave its text alone.
    var addingInList = false
    /// The day quick add starts with as the do date, when opened from a day in Upcoming.
    var addingDay: String?

    /// Opens quick add with `day`, a `YYYY-MM-DD` string, already chosen as the do date.
    func startAdding(on day: String) {
        addingDay = day
        adding = true
    }
    /// The task open in the detail sheet.
    var editing: EditingTask?
    /// A category being added or edited, in the editor sheet.
    var categoryDraft: CategoryDraft?
    /// A category waiting for the delete to be confirmed.
    var deletingCategory: CategoryItem?
    /// The tasks picked for a bulk change, or `nil` when the lists aren't in selection mode.
    var selection: Set<String>?
    /// Selection mode came from "Select Task", so a tap adds a task to it, as on the iPhone.
    /// Otherwise the split layout picks as the Mac does: click, Command-click, Shift-click.
    var selectsByTapping = false
    /// Where Shift-click ranges and the arrow keys start from, in the split layout.
    var selectionAnchor: String?
    /// The far end of a range grown with Shift and the arrow keys.
    var selectionEnd: String?
    /// The split layout's list, its tasks as shown, for Shift-click ranges and the arrow keys.
    var visibleOrder: [String] = []
    /// What the split layout's sidebar has chosen.
    var sidebarItem = SidebarItem.today {
        didSet {
            selection = nil
            selectionAnchor = nil
        }
    }
    /// Bumped to put the cursor in the search field, for Command-F.
    var searchRequests = 0
    /// A menu command asked to delete the picked tasks, waiting for the confirmation.
    var confirmingDelete = false
    /// A menu command or key asked for a category, priority or do date for the picked tasks.
    var choosing: TaskChooser?
    /// Bumped to open the shown list's own "Add task" row, for the A key.
    var addInListRequests = 0
    /// Asks Upcoming to move a week on or back, for Shift and an arrow key.
    var weekStep: WeekStep?
    /// The list of keyboard shortcuts is showing.
    var showingShortcuts = false

    enum TaskChooser: String, Identifiable {
        case category
        case priority
        case doDate

        var id: String { rawValue }
    }
    /// The task being dragged to a new place, and where the drop line shows.
    var taskDrag: TaskDrag?
    /// The phone's zone, when it has moved away from the one mem is set to.
    var suggestedTimeZone: TimeZone?

    struct TaskDrag: Equatable {
        let id: String
        var drop: TaskDrop?
        /// The task whose top edge the drop line is on.
        var lineAbove: String?
        /// The task whose bottom edge it's on, when the gap is below the last task.
        var lineBelow: String?
    }

    struct EditingTask: Identifiable {
        var id: String
    }

    /// One request to move Upcoming, told apart from the last so the same step can repeat.
    struct WeekStep: Equatable {
        let weeks: Int
        let id = UUID()
    }

    /// The task quick add last added, confirmed in a toast.
    var added: AddedTask?
    /// A task to open in the detail sheet once quick add has closed: a sheet can't present while
    /// another is still dismissing.
    var openAfterAdding: String?

    struct AddedTask: Identifiable, Equatable {
        var taskId: String
        /// `nil` when the server will read the text, so where it lands isn't known yet.
        var categoryName: String?

        var id: String { taskId }
    }

    /// Bumped on every reload. Reads that go straight to the store depend on it, so views
    /// showing them refresh when a sync lands.
    private var revision = 0
    /// Called when Today's tasks change. The apps refresh Siri's task names here, since their
    /// App Shortcuts can only be declared in the app's own target.
    @ObservationIgnored public var todayChanged: (() -> Void)?

    let store: MemStore
    let parser: TaskParser?
    private let preferences: Preferences
    private let tokens: any TokenStore
    private var session: AuthSession?
    private var engine: SyncEngine?
    private var transport: (any SyncTransport)?
    private var server: URL?
    @ObservationIgnored private var notifications: Notifications?
    #if os(iOS)
        @ObservationIgnored private var locationAlarms: LocationAlarms?
        @ObservationIgnored private var priorityAlarms: PriorityAlarms?
        @ObservationIgnored private var watchLink: WatchLink?
    #endif
    /// Whether a paired Watch has mem installed, so Settings offers to sign it in.
    private(set) var isWatchReady = false
    private var live: Task<Void, Never>?

    init(
        store: MemStore, parser: TaskParser?, preferences: Preferences, tokens: any TokenStore,
        demo: Bool = false
    ) {
        self.store = store
        self.parser = parser
        self.preferences = preferences
        self.tokens = tokens
        preferences.adoptTimeZoneIfUnset(Self.deviceTimeZone)
        // Everything that reads TimeZone.current or Calendar.current, SwiftUI's date formatting
        // included, then works in the chosen zone, without each call site passing it in.
        NSTimeZone.default = preferences.timeZone
        phase = demo ? .signedIn : .signedOut
        if !demo, let server = preferences.server, (try? tokens.load()) != nil {
            connect(to: server)
            phase = .signedIn
        }
        if !demo {
            notifications = Notifications(model: self)
            #if os(iOS)
                priorityAlarms = PriorityAlarms()
                watchLink = WatchLink(
                    changed: { [weak self] in
                        self?.isWatchReady = self?.watchLink?.isWatchReady ?? false
                    },
                    relay: { [weak self] in SyncRelay(transport: self?.transport) })
                watchLink?.updateFocus(preferences.activeFocusProfileId)
                // Only the iPhone fires location alarms, so an iPad beside it doesn't repeat them.
                if UIDevice.current.userInterfaceIdiom == .phone {
                    locationAlarms = LocationAlarms(
                        preferences: preferences,
                        onCrossing: { [weak self] placeId, crossing in
                            self?.crossed(placeId, crossing)
                        },
                        onMove: { [weak self] in
                            guard let self else { return }
                            Task { await self.whileAwake { self.watchPlaces() } }
                        })
                }
            #endif
        }
        reload()
        if phase == .signedIn {
            Task { await notifications?.requestAuthorization() }
        }
    }

    public static func live() -> AppModel {
        #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-demo") {
                return demo()
            }
            debugSignIn(tokens: KeychainTokenStore(), preferences: .shared)
        #endif
        let preferences = Preferences.shared
        let clock = HybridClock(nodeId: preferences.nodeId)
        do {
            let store = try MemStore(url: try Preferences.storeURL(), clock: clock)
            return AppModel(
                store: store, parser: try? TaskParser(), preferences: preferences,
                tokens: KeychainTokenStore())
        } catch {
            // The store is the app: without it there's nothing to show.
            fatalError("Couldn't open the local store: \(error)")
        }
    }

    var categories: [String: CategoryItem] {
        Dictionary(uniqueKeysWithValues: fullOutline.map { ($0.id, $0.category) })
    }

    // MARK: Signing in

    func signIn(server: URL, authenticate: Authenticate) async {
        notice = nil
        let client = OAuthClient(server: server)
        let pkce = PKCE.random()
        let state = PKCE.random().verifier
        do {
            let callback = try await authenticate(client.authorizationURL(pkce: pkce, state: state))
            let code = try client.code(from: callback, state: state)
            let session = AuthSession(client: client, store: tokens)
            try await session.signIn(code: code, pkce: pkce)
            // Another server's rows and cursor mean nothing here.
            if preferences.server != server {
                try store.reset()
            }
            preferences.server = server
            connect(to: server)
            phase = .signedIn
            reload()
            await sync()
            startLiveUpdates()
            await notifications?.requestAuthorization()
            if let pushToken {
                await registerForPushes(token: pushToken)
            }
        } catch ASWebAuthenticationSessionError.canceledLogin {
            return
        } catch {
            notice = Self.describe(error)
        }
    }

    #if os(iOS)
        /// Signs the Watch in as a client of its own, then hands it the tokens. The phone's own
        /// sign-in is untouched.
        func signInWatch(authenticate: Authenticate) async -> Bool {
            guard let server = preferences.server, let watchLink else { return false }
            let client = OAuthClient(server: server, clientId: WatchMessages.clientId)
            let pkce = PKCE.random()
            let state = PKCE.random().verifier
            do {
                let callback = try await authenticate(
                    client.authorizationURL(pkce: pkce, state: state))
                let code = try client.code(from: callback, state: state)
                let tokens = try await client.exchange(code: code, pkce: pkce)
                try watchLink.send(WatchMessages.SignIn(server: server, tokens: tokens))
                return true
            } catch ASWebAuthenticationSessionError.canceledLogin {
                return false
            } catch {
                notice = Self.describe(error)
                return false
            }
        }
    #endif

    func signOut() {
        stopLiveUpdates()
        notifications?.schedule([])
        unregisterForPushes()
        try? tokens.clear()
        session = nil
        engine = nil
        transport = nil
        phase = .signedOut
    }

    private func connect(to server: URL) {
        let session = AuthSession(client: OAuthClient(server: server), store: tokens)
        let transport = HTTPSyncTransport(baseURL: server) { try await session.accessToken() }
        self.server = server
        self.session = session
        self.transport = transport
        engine = SyncEngine(store: store, transport: transport)
    }

    // MARK: Silent pushes

    private var pushToken: Data?

    /// Registers this install for silent pushes. Run on every launch: iOS can change the token,
    /// and registering again keeps the device tied to the current grant.
    public func registerForPushes(token: Data) async {
        pushToken = token
        guard let registrar = registrar() else { return }
        #if DEBUG
            let environment = APNsEnvironment.sandbox
        #else
            let environment = APNsEnvironment.production
        #endif
        // Without a registration the app still syncs on launch and from background refresh, so
        // a failure here isn't worth interrupting the user for.
        if let id = try? await registrar.register(token: token, environment: environment) {
            preferences.deviceId = id
        }
    }

    /// Stops pushes to this install before its tokens go. Best effort: once the grant is gone the
    /// server forgets the device anyway.
    private func unregisterForPushes() {
        guard let server, let id = preferences.deviceId,
            let accessToken = try? tokens.load()?.accessToken
        else { return }
        preferences.deviceId = nil
        // The tokens are cleared as soon as this returns, so the request takes its own copy.
        let registrar = DeviceRegistrar(server: server) { accessToken }
        Task { try? await registrar.unregister(deviceId: id) }
    }

    private func registrar() -> DeviceRegistrar? {
        guard let server, let session else { return nil }
        return DeviceRegistrar(server: server) { try await session.accessToken() }
    }

    // MARK: Live updates

    /// Streams changes in the foreground, or polls in Low Power Mode, where a socket held open
    /// costs more battery than a request a minute.
    public func startLiveUpdates(lowPower: Bool = ProcessInfo.processInfo.isLowPowerModeEnabled) {
        stopLiveUpdates()
        guard let server, let session else { return }
        let updates = LiveUpdates(
            connector: WebSocketConnector(server: server), session: session, store: store,
            sync: { [weak self] in await self?.sync() })
        live = Task { [weak self] in
            if lowPower {
                await updates.poll()
            } else if await updates.stream() == .revoked, !Task.isCancelled {
                self?.signOut()
                self?.notice = "Your session ended. Sign in again."
            }
        }
    }

    public func stopLiveUpdates() {
        live?.cancel()
        live = nil
    }

    // MARK: Syncing

    /// Returns whether the sync reached the server.
    @discardableResult
    public func sync() async -> Bool {
        guard let engine, !isSyncing else { return false }
        isSyncing = true
        defer { isSyncing = false }
        var succeeded = false
        do {
            try await syncRetryingUnauthorized(engine)
            notice = nil
            succeeded = true
            preferences.lastSyncedAt = Date()
            syncError = nil
        } catch SyncError.unauthorized {
            signOut()
            notice = "Your session ended. Sign in again."
        } catch {
            notice = Self.describe(error)
            syncError = notice
        }
        reload()
        return succeeded
    }

    /// A 401 usually means the access token expired early or was revoked. One refresh tells
    /// those apart: if the refresh fails too, the grant is gone.
    private func syncRetryingUnauthorized(_ engine: SyncEngine) async throws {
        do {
            _ = try await engine.sync()
        } catch SyncError.unauthorized {
            try await session?.invalidateAccessToken()
            _ = try await engine.sync()
        }
    }

    func reload() {
        do {
            focusProfiles = try store.focusProfiles()
            focus = try store.focus(profileId: preferences.activeFocusProfileId)
            let latest = try store.today(focus: focus)
            // Reloads count against the widget's daily budget in the background, so only ask
            // when what it shows has changed.
            if latest != today {
                WidgetCenter.shared.reloadAllTimelines()
                todayChanged?()
            }
            today = latest
            revision += 1
            let categories = try store.categories()
            fullOutline = Today.outline(categories)
            outline = Today.outline(categories.filter(focus.shows))
            allTasks = try store.tasks()
            inbox =
                try categories.first(where: \.isInbox).map {
                    try store.nestedOpenTasks(inCategory: $0.id)
                } ?? []
            upcoming = try store.upcoming(focus: focus)
            counts = try store.openTaskCounts()
            alarmedTaskIds = try store.alarmedTaskIds()
            places = try store.places()
            let alarms = phase == .signedIn ? try store.upcomingAlarms(focus: focus) : []
            scheduleAlarms(alarms)
            watchPlaces()
        } catch {
            notice = Self.describe(error)
        }
    }

    // MARK: Background work

    /// Runs work that can arrive while the app is suspended, such as a silent push. On iOS the
    /// store is suspended in the background, so this resumes it, then suspends it again unless the
    /// app has come to the foreground meanwhile. A Mac app isn't suspended, so it just runs.
    public func whileAwake<RESULT>(_ work: @MainActor () async -> RESULT) async -> RESULT {
        #if os(iOS)
            MemStore.resume()
            let result = await work()
            if UIApplication.shared.applicationState == .background {
                MemStore.suspend()
            }
            return result
        #else
            return await work()
        #endif
    }

    // MARK: Alarms

    /// Runs what the user chose on an alarm's notification.
    func handleAlarmAction(_ action: String, alarmId: String, taskId: String) {
        if action == AlarmNotifications.doneAction {
            perform { try store.complete(taskId: taskId) }
        } else if action == AlarmNotifications.customSnoozeAction {
            customSnooze = CustomSnooze(id: alarmId)
        } else if let option = SnoozeOption(rawValue: action) {
            snooze(alarmId: alarmId, until: option.until(now: Date(), timeZone: .current))
        }
    }

    /// Snoozes the task's alarm that just went off, or else its next one. Returns `false` when it
    /// has none to snooze.
    func snooze(taskId: String, option: SnoozeOption) -> Bool {
        var snoozed = false
        perform {
            snoozed = try store.snooze(
                taskId: taskId, until: option.until(now: Date(), timeZone: .current))
        }
        return snoozed
    }

    func snooze(alarmId: String, until date: Date) {
        perform { try store.snooze(alarmId: alarmId, until: date) }
    }

    // MARK: Tasks

    func preview(_ text: String) -> TaskDraft? {
        guard let parser, !text.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        return try? parser.parse(
            text, now: Date(), timeZone: TimeZone.current.identifier,
            // Every category but the archived ones, so "#Work" still files a task there while a
            // profile hides Work.
            categories: fullOutline.filter { !focus.archivedCategoryIds.contains($0.id) }.map {
                ParserCategory(id: $0.id, name: $0.category.name)
            })
    }

    /// A reminder chosen in quick add, before its task exists.
    struct NewReminder: Identifiable, Equatable {
        var id = UUID()
        var trigger: AlarmItem.Trigger
        var isPriority: Bool

        /// A reminder relative to a date the task ended up without has nothing to go off from.
        func fits(_ draft: TaskDraft) -> Bool {
            guard case .relative(let anchor, _) = trigger else { return true }
            switch anchor {
            case .doDate: return draft.doDate != nil
            case .deadline: return draft.deadline != nil
            }
        }
    }

    /// Adds a task from a line of text, with what quick add set beside it. `adjust` applies what
    /// was picked in quick add's chips, over what the parser read. With `parentId`, it's a
    /// sub-task of that task. `confirms` shows the toast that offers to open it, which Siri,
    /// speaking its own confirmation, does without.
    @discardableResult
    func add(
        _ text: String, notes: String = "", reminders: [NewReminder] = [],
        parentId: String? = nil, confirms: Bool = true,
        adjust: (TaskDraft) -> TaskDraft = { $0 }
    ) -> AddedTask? {
        if let parentId {
            addSubTask(text, notes: notes, reminders: reminders, to: parentId, adjust: adjust)
            return nil
        }
        var result: AddedTask?
        perform {
            if let draft = preview(text) {
                let adjusted = adjust(draft)
                let id = try store.addTask(adjusted, notes: notes)
                for reminder in reminders where reminder.fits(adjusted) {
                    try store.addAlarm(
                        taskId: id, trigger: reminder.trigger, isPriority: reminder.isPriority)
                }
                let category = adjusted.categoryId.flatMap { categories[$0] }
                result = AddedTask(taskId: id, categoryName: category?.name ?? "Inbox")
            } else {
                // Without the parser, the server reads the text when it syncs. Chip choices are
                // lost then, but the iPhone always bundles the parser.
                let id = try store.addUnparsedTask(text, enteredAt: Date(), timeZone: .current)
                result = AddedTask(taskId: id, categoryName: nil)
            }
        }
        if let result, confirms {
            added = result
        }
        return result
    }

    /// No toast confirms a sub-task: it appears in the parent's sheet, just behind quick add.
    private func addSubTask(
        _ text: String, notes: String, reminders: [NewReminder], to parentId: String,
        adjust: (TaskDraft) -> TaskDraft
    ) {
        // Without the parser the whole line is the title; the server can't parse a sub-task
        // later, as it only reads raw text for a task of its own.
        let draft = adjust(preview(text) ?? TaskDraft(title: text))
        // Text that was all date, such as "tomorrow", leaves no title, which the server refuses.
        guard !draft.title.isEmpty else { return }
        perform {
            guard let id = try store.addSubTask(draft, to: parentId, notes: notes) else { return }
            for reminder in reminders where reminder.fits(draft) {
                try store.addAlarm(
                    taskId: id, trigger: reminder.trigger, isPriority: reminder.isPriority)
            }
        }
    }

    /// Closes quick add and opens the task it just added.
    func openAdded(_ task: AddedTask) {
        added = nil
        openAfterAdding = task.taskId
        adding = false
    }

    func toggle(_ task: TaskItem) {
        perform {
            if task.isCompleted {
                try store.reopen(taskId: task.id)
            } else {
                try store.complete(taskId: task.id)
            }
        }
    }

    func delete(_ task: TaskItem) {
        undoably("Task deleted") { try store.deleteTask(id: task.id) }
    }

    /// Completing this task should ask whether its open sub-tasks are done too.
    func asksAboutSubTasks(_ task: TaskItem) -> Bool {
        !task.isCompleted && (subTaskProgress(of: task.id)?.open ?? 0) > 0
    }

    func complete(_ task: TaskItem, includingSubTasks: Bool) {
        perform { try store.complete(taskId: task.id, includingSubTasks: includingSubTasks) }
    }

    func subTasks(of taskId: String) -> [TaskItem] {
        _ = revision
        return (try? store.subTasks(of: taskId)) ?? []
    }

    func subTaskProgress(of taskId: String) -> SubTaskProgress? {
        _ = revision
        return try? store.subTaskProgress(of: taskId)
    }

    func edit(_ taskId: String, _ edit: TaskEdit) {
        perform { try store.edit(taskId: taskId, edit) }
    }

    func rescheduleOverdue(to date: TaskDate) {
        var moved = 0
        undoably(TaskCount.describe(moved) + " rescheduled") {
            moved = try store.rescheduleOverdue(to: date, focus: focus)
        }
    }

    func moveTask(_ taskId: String, to drop: TaskDrop) {
        perform { try store.moveTask(id: taskId, to: drop) }
    }

    /// The phone's own zone, which TimeZone.current stops reporting once the default is set.
    static var deviceTimeZone: TimeZone {
        NSTimeZone.resetSystemTimeZone()
        return NSTimeZone.system
    }

    /// Whether there's a server to sync with. Demo data has none.
    var canSync: Bool {
        engine != nil
    }

    var lastSyncedAt: Date? {
        _ = revision
        return preferences.lastSyncedAt
    }

    var timeZone: TimeZone {
        _ = revision
        return preferences.timeZone
    }

    /// Looks for the phone having moved to another zone, to offer switching to it.
    public func checkTimeZone() {
        suggestedTimeZone = preferences.suggestedTimeZone(device: Self.deviceTimeZone)
    }

    func chooseTimeZone(_ timeZone: TimeZone) {
        preferences.setTimeZone(timeZone)
        NSTimeZone.default = timeZone
        suggestedTimeZone = nil
        // Today and the widget depend on the zone even when no task has changed.
        WidgetCenter.shared.reloadAllTimelines()
        reload()
    }

    func declineSuggestedTimeZone() {
        if let suggestedTimeZone {
            preferences.declineTimeZone(suggestedTimeZone)
        }
        suggestedTimeZone = nil
    }

    /// How many reminders go off at a place, all of which go when it's deleted.
    func reminderCount(atPlace placeId: String) -> Int {
        let alarms = (try? store.alarms()) ?? []
        return alarms.filter { alarm in
            if case .location(let id, _) = alarm.trigger { return id == placeId }
            return false
        }.count
    }

    func deletePlace(_ placeId: String) {
        perform { try store.delete(.place, id: placeId) }
    }

    func duplicate(_ task: TaskItem) {
        perform { try store.duplicateTask(id: task.id) }
    }

    func startSelecting(_ taskId: String) {
        selection = [taskId]
        selectsByTapping = true
    }

    /// A click on a task in the split layout, with the modifier keys held.
    func click(_ taskId: String, _ click: ListSelection.Click) {
        var picked = picked
        picked.click(taskId, click, in: visibleOrder)
        show(picked)
    }

    /// The tasks picked, or the one open, for a list that picks its rows itself, as a Mac's does.
    var pickedIds: Set<String> {
        picked.ids
    }

    /// Takes the tasks a Mac's list picked, by click, Command-click, Shift-click or an arrow key.
    func pick(_ ids: Set<String>) {
        // After Select Task, each row takes its own clicks, to add or remove its task.
        guard !selectsByTapping else { return }
        var picked = picked
        picked.replace(with: ids, in: visibleOrder)
        show(picked)
    }

    /// Moves to the next or previous task in the split layout's list, for the arrow keys.
    func step(_ offset: Int) {
        var picked = picked
        picked.step(offset, in: visibleOrder)
        show(picked)
    }

    /// Grows or shrinks the picked range, for Shift and an arrow key.
    func extend(_ offset: Int) {
        var picked = picked
        picked.extend(offset, in: visibleOrder)
        show(picked)
    }

    /// Starts picking several tasks with the open one, or adds the task the keys are on to those
    /// picked, or takes it out, for X.
    func togglePickedAtAnchor() {
        if selection == nil, let id = editing?.id {
            // One picked task is shown open, so the open task becomes a bulk selection of one.
            editing = nil
            selection = [id]
            selectionAnchor = id
            selectionEnd = nil
            selectsByTapping = false
        } else if let anchor = selectionAnchor {
            click(anchor, .toggle)
        }
    }

    /// Opens the task the arrow keys last left on, for Return once the inspector is closed.
    func openAnchor() {
        guard editing == nil, selection == nil, let selectionAnchor,
            visibleOrder.contains(selectionAnchor)
        else { return }
        editing = EditingTask(id: selectionAnchor)
    }

    /// Steps back from picking: drops a bulk selection, or closes the open task.
    func deselect() {
        selectionEnd = nil
        if selection != nil {
            selection = nil
        } else {
            editing = nil
        }
    }

    /// The tasks a menu command or the bulk bar acts on: those picked, or else the one open.
    var targetTaskIds: [String] {
        if let selection {
            return visibleOrder.filter(selection.contains)
                + selection.subtracting(visibleOrder).sorted()
        }
        return editing.map { [$0.id] } ?? []
    }

    private var picked: ListSelection {
        ListSelection(
            ids: selection ?? Set(editing.map { [$0.id] } ?? []),
            anchor: selectionAnchor ?? editing?.id, end: selectionEnd)
    }

    /// One task opens in the inspector; several are a bulk selection, which closes it.
    private func show(_ picked: ListSelection) {
        selectionAnchor = picked.anchor
        selectionEnd = picked.end
        selectsByTapping = false
        if let single = picked.single {
            selection = nil
            editing = EditingTask(id: single)
        } else if picked.ids.isEmpty {
            selection = nil
            editing = nil
        } else {
            editing = nil
            selection = picked.ids
        }
    }

    /// Completes, or reopens, each picked task, for Command-Return.
    func toggleTargets() {
        let tasks = targetTaskIds.compactMap { task(id: $0) }
        perform {
            for task in tasks {
                if task.isCompleted {
                    try store.reopen(taskId: task.id)
                } else {
                    try store.complete(taskId: task.id)
                }
            }
        }
    }

    func duplicateTargets() {
        let ids = targetTaskIds
        perform {
            for id in ids {
                try store.duplicateTask(id: id)
            }
        }
    }

    func toggleSelected(_ taskId: String) {
        guard var ids = selection else { return }
        if ids.contains(taskId) {
            ids.remove(taskId)
        } else {
            ids.insert(taskId)
        }
        selection = ids
    }

    /// Applies one edit to every picked task, then leaves selection mode.
    func editSelected(_ edit: TaskEdit) {
        let ids = targetTaskIds
        selection = nil
        perform {
            for id in ids {
                try store.edit(taskId: id, edit)
            }
        }
    }

    func deleteSelected() {
        let ids = targetTaskIds
        selection = nil
        editing = nil
        let message = ids.count == 1 ? "Task deleted" : "\(ids.count) tasks deleted"
        undoably(message) {
            for id in ids {
                try store.deleteTask(id: id)
            }
        }
    }

    /// Takes back the change the banner offers.
    func undo() {
        guard let offer = undoOffer else { return }
        undoOffer = nil
        perform {
            if try !store.undo(offer.change) {
                notice = "It's already synced, so it can't be undone."
            }
        }
    }

    /// Writes so it can be undone from a banner. The change shows at once but is held back from
    /// the server until the banner has gone, then synced. The message is read after the write,
    /// so it can count what the write touched.
    private func undoably(_ message: @autoclosure () -> String, _ write: () throws -> Void) {
        let holdUntil = Date().addingTimeInterval(Self.undoWindow + Self.undoGrace)
        var change: UndoableChange?
        perform { change = try store.undoable(holdUntil: holdUntil, write) }
        guard let change else { return }
        undoOffer = UndoOffer(message: message(), change: change)
        Task {
            try? await Task.sleep(until: .now + .seconds(holdUntil.timeIntervalSinceNow + 0.5))
            await sync()
        }
    }

    func task(id: String) -> TaskItem? {
        _ = revision
        return try? store.task(id: id)
    }

    func alarms(forTask taskId: String) -> [AlarmItem] {
        _ = revision
        return (try? store.alarms(forTask: taskId)) ?? []
    }

    func addAlarm(to taskId: String, trigger: AlarmItem.Trigger, isPriority: Bool) {
        perform { try store.addAlarm(taskId: taskId, trigger: trigger, isPriority: isPriority) }
    }

    /// Saves a place for a location reminder and returns its ID, or `nil` if the write failed.
    func addPlace(
        name: String, address: String?, latitude: Double, longitude: Double, radiusM: Int
    ) -> String? {
        var id: String?
        perform {
            id = try store.addPlace(
                name: name, address: address, latitude: latitude, longitude: longitude,
                radiusM: radiusM)
        }
        return id
    }

    func setPlaceRadius(_ placeId: String, radiusM: Int) {
        perform { try store.setPlaceRadius(id: placeId, radiusM: radiusM) }
    }

    func addCategory(name: String, parentId: String?) {
        perform { try store.addCategory(name: name, parentId: parentId) }
    }

    func editCategory(_ id: String, name: String, parentId: String?) {
        perform { try store.editCategory(id: id, name: name, parentId: parentId) }
    }

    func moveCategory(_ id: String, to drop: CategoryDrop) {
        perform { try store.moveCategory(id: id, into: drop.parentId, after: drop.afterId) }
    }

    func categoryNameTaken(_ name: String, except id: String?) -> Bool {
        (try? store.categoryNameTaken(name, except: id)) ?? false
    }

    func deleteCategory(_ id: String) {
        let name = categories[id]?.name ?? "Category"
        undoably("\(name) deleted") { try store.deleteCategory(id: id) }
    }

    /// The categories archived themselves, in tree order. Those beneath them come back with them.
    var archivedCategories: [CategoryItem] {
        fullOutline.map(\.category).filter(\.isArchived)
    }

    func setArchived(_ category: CategoryItem, _ archived: Bool) {
        let message = "\(category.name) \(archived ? "archived" : "unarchived")"
        undoably(message) { try store.setArchived(categoryId: category.id, archived) }
    }

    /// Asks to confirm deleting a category. The Inbox can't be deleted, so it's ignored.
    func requestDeleteCategory(_ category: CategoryItem) {
        if !category.isInbox {
            deletingCategory = category
        }
    }

    /// What deleting a category would move, for its confirmation.
    func deletionImpact(of id: String) -> CategoryDeletionImpact? {
        try? store.deletionImpact(of: id)
    }

    /// How a reminder reads, naming its place for a location reminder.
    func describe(_ trigger: AlarmItem.Trigger) -> String {
        if case .location(let placeId, let onArrival) = trigger,
            let place = places.first(where: { $0.id == placeId })
        {
            return onArrival ? "Arriving at \(place.name)" : "Leaving \(place.name)"
        }
        return AlarmText.describe(trigger)
    }

    func deleteAlarm(_ alarm: AlarmItem) {
        perform { try store.delete(.alarm, id: alarm.id) }
    }

    /// Priority alarms go to AlarmKit where it's allowed, and the rest are notifications.
    private func scheduleAlarms(_ alarms: [ScheduledAlarm]) {
        #if os(iOS)
            if let priorityAlarms {
                priorityAlarms.requestAccessIfNeeded(for: alarms)
                if priorityAlarms.isAuthorized {
                    priorityAlarms.schedule(alarms.filter(\.isPriority))
                    notifications?.schedule(alarms.filter { !$0.isPriority })
                    return
                }
            }
        #endif
        notifications?.schedule(alarms)
    }

    // MARK: Location alarms

    /// Watches the nearest places that open tasks' location alarms use.
    private func watchPlaces() {
        #if os(iOS)
            guard let locationAlarms else { return }
            guard phase == .signedIn else {
                locationAlarms.watch([])
                return
            }
            let here = locationAlarms.lastLocation
            if let places = try? store.watchedPlaces(
                latitude: here?.latitude, longitude: here?.longitude)
            {
                locationAlarms.watch(places)
            }
        #endif
    }

    private func crossed(_ placeId: String, _ crossing: Crossing) {
        Task {
            await whileAwake {
                if let firings = try? store.locationFirings(at: placeId, crossing, focus: focus) {
                    notifications?.deliver(firings)
                }
            }
        }
    }

    // MARK: Focus

    /// Switches to the focus profile a Focus filter picked, or to none when the Focus ends.
    /// Delivers the alarms the old profile held back that the new one doesn't, and posts the
    /// Today summary if the new profile asks for it.
    public func applyFocus(profileId: String?) {
        let previous = focus
        let activatedAt = preferences.focusActivatedAt
        preferences.activeFocusProfileId = profileId
        preferences.focusActivatedAt = profileId == nil ? nil : Date()
        reload()
        WidgetCenter.shared.reloadAllTimelines()
        #if os(iOS)
            watchLink?.updateFocus(profileId)
        #endif
        if previous.profile != nil, let activatedAt,
            let held = try? store.heldAlarms(by: previous, after: activatedAt)
        {
            notifications?.deliver(held.filter { focus.shows($0.task) })
        }
        if let profile = focus.profile, profile.notifyOnActivate,
            profile.id != previous.profile?.id
        {
            notifications?.post(
                title: profile.name,
                body: Focus.summary(of: today, categories: fullOutline.map(\.category)))
        }
    }

    func saveFocusProfile(
        id: String?, name: String, hiddenCategoryIds: [String], notifyOnActivate: Bool
    ) {
        perform {
            if let id {
                try store.editFocusProfile(
                    id: id, name: name, hiddenCategoryIds: hiddenCategoryIds,
                    notifyOnActivate: notifyOnActivate)
            } else {
                try store.addFocusProfile(
                    name: name, hiddenCategoryIds: hiddenCategoryIds,
                    notifyOnActivate: notifyOnActivate)
            }
        }
    }

    func deleteFocusProfile(_ profileId: String) {
        perform { try store.delete(.focusProfile, id: profileId) }
    }

    func focusProfileNameTaken(_ name: String, except id: String?) -> Bool {
        (try? store.focusProfileNameTaken(name, except: id)) ?? false
    }

    func search(_ query: String) -> [TaskItem] {
        (try? store.search(query, focus: focus)) ?? []
    }

    /// `tasks` with their open sub-tasks beneath them, as every list shows them.
    func nested(_ tasks: [TaskItem], parents: Set<String>? = nil) -> [NestedTask] {
        Today.nested(tasks, all: allTasks, parents: parents)
    }

    func openTasks(in category: CategoryItem) -> [NestedTask] {
        _ = revision
        return (try? store.nestedOpenTasks(inCategory: category.id)) ?? []
    }

    /// Writes locally, shows the result straight away, then syncs it.
    private func perform(_ write: () throws -> Void) {
        do {
            try write()
        } catch {
            notice = Self.describe(error)
        }
        reload()
        Task { await sync() }
    }

    static func describe(_ error: any Error) -> String {
        switch error {
        case AuthError.signedOut:
            return "Your session ended. Sign in again."
        case AuthError.refused(let reason):
            return reason
        case AuthError.unavailable, SyncError.unavailable:
            return "Can't reach the server. Changes are saved and will sync later."
        case SyncError.rejected(let reason):
            return "The server refused a change: \(reason)"
        default:
            return error.localizedDescription
        }
    }
}
