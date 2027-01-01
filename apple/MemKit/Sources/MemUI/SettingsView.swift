import AuthenticationServices
import CoreLocation
import MemKit
import SwiftUI
import UserNotifications

public struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage(Appearance.key) private var appearance = Appearance.system
    @State private var status = DeviceStatus()
    #if os(iOS)
        @Environment(\.webAuthenticationSession) private var webAuthenticationSession
        @State private var watchSignIn = WatchSignIn.idle
    #endif

    public init() {}

    public var body: some View {
        Form {
            Section {
                LabeledContent("Server", value: Preferences.shared.server?.host() ?? "None")
                Button {
                    Task { await model.sync() }
                } label: {
                    HStack(spacing: 14) {
                        Image(systemName: "arrow.triangle.2.circlepath")
                            .foregroundStyle(Theme.accent)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Sync")
                                .foregroundStyle(Color.primary)
                            // Redrawn each second so the time since the last sync counts up
                            // while the screen is open.
                            TimelineView(.periodic(from: .now, by: 1)) { context in
                                Text(syncStatus(now: context.date))
                                    .font(.footnote)
                                    .foregroundStyle(
                                        model.syncError == nil ? Color.secondary : Color.red)
                            }
                        }
                        Spacer()
                        if model.isSyncing {
                            ProgressView()
                        }
                    }
                }
                .disabled(model.isSyncing || !model.canSync)
            } header: {
                Text("Account")
            }

            Section("Appearance") {
                Picker("Theme", selection: $appearance) {
                    Text("Automatic").tag(Appearance.system)
                    Text("Light").tag(Appearance.light)
                    Text("Dark").tag(Appearance.dark)
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }

            Section {
                NavigationLink {
                    TimeZonePicker()
                } label: {
                    LabeledContent("Time Zone", value: TimeZoneText.city(model.timeZone))
                }
            } header: {
                Text("Date and Time")
            } footer: {
                Text(
                    "Today, and tasks and reminders with a time, follow this zone. mem asks before switching when your iPhone moves to another one."
                )
            }

            Section {
                NavigationLink {
                    FocusProfilesView()
                } label: {
                    LabeledContent(
                        "Focus Profiles", value: model.focus.profile?.name ?? "None Active")
                }
            } header: {
                Text("Focus")
            } footer: {
                Text("Hide categories while a Focus is on.")
            }

            #if os(iOS)
                if model.isWatchReady {
                    Section {
                        Button {
                            Task { await signInWatch() }
                        } label: {
                            LabeledContent("Sign In on Apple Watch") {
                                switch watchSignIn {
                                case .idle: EmptyView()
                                case .signingIn: ProgressView()
                                case .sent: Text("Sent")
                                }
                            }
                        }
                        .disabled(watchSignIn == .signingIn)
                    } header: {
                        Text("Apple Watch")
                    } footer: {
                        Text(
                            "Signs your Watch in to this server, so it keeps Today up to date on its own, even away from your iPhone."
                        )
                    }
                }
            #endif

            #if os(macOS)
                QuickAddShortcutSection()
            #endif

            Section("Locations") {
                NavigationLink {
                    PlacesView()
                } label: {
                    LabeledContent("Saved Locations", value: model.places.count, format: .number)
                }
            }

            // These open the iPhone's Settings app, which the Mac doesn't have.
            #if os(iOS)
                Section {
                    SettingsLink(title: "Manage Location Access", value: status.location) {
                        open(UIApplication.openSettingsURLString)
                    }
                } footer: {
                    Text(
                        "Location reminders need access to your location, with Precise Location on."
                    )
                }

                Section {
                    SettingsLink(
                        title: "Enable Time-Sensitive Notifications", value: status.timeSensitive
                    ) {
                        open(UIApplication.openNotificationSettingsURLString)
                    }
                } header: {
                    Text("Reminders Not Working?")
                } footer: {
                    Text("Lets priority reminders through Focus and notification summaries.")
                }

                Section {
                    SettingsLink(
                        title: "Enable Background App Refresh", value: status.backgroundRefresh
                    ) {
                        open(UIApplication.openSettingsURLString)
                    }
                } footer: {
                    Text(
                        "Keeps tasks and reminders up to date while mem isn't open, so reminders changed on another device go off on time."
                    )
                }
            #endif

            Section {
                Button(role: .destructive) {
                    model.signOut()
                } label: {
                    Text("Log Out")
                        .frame(maxWidth: .infinity)
                }
            } footer: {
                Text("mem \(Self.version)")
                    .font(.caption2)
                    .frame(maxWidth: .infinity)
                    .padding(.top, 16)
            }
        }
        .navigationTitle("Settings")
        .task(id: scenePhase) {
            // Coming back from iOS Settings shows what changed there.
            if scenePhase == .active {
                status = await DeviceStatus.current()
            }
        }
    }

    #if os(iOS)
        private enum WatchSignIn {
            case idle, signingIn, sent
        }

        private func signInWatch() async {
            watchSignIn = .signingIn
            let sent = await model.signInWatch { url in
                try await webAuthenticationSession.authenticate(
                    using: url, callback: .customScheme("au.id.eftos.myles.mem"),
                    preferredBrowserSession: .ephemeral, additionalHeaderFields: [:])
            }
            watchSignIn = sent ? .sent : .idle
        }
    #endif

    private func open(_ address: String) {
        if let url = URL(string: address) {
            openURL(url)
        }
    }

    private func syncStatus(now: Date) -> String {
        if model.isSyncing {
            return "Syncing…"
        }
        if !model.canSync {
            return "Demo data doesn't sync"
        }
        if let error = model.syncError {
            return "Couldn't sync: \(error)"
        }
        guard let date = model.lastSyncedAt else { return "Not synced yet" }
        if now.timeIntervalSince(date) < 5 {
            return "Last successful sync: just now"
        }
        let relative = date.formatted(.relative(presentation: .numeric, unitsStyle: .wide))
        return "Last successful sync: \(relative)"
    }

    private static var version: String {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "?"
        let build = info?["CFBundleVersion"] as? String ?? "?"
        return "\(version) (\(build))"
    }
}

/// A row that opens iOS Settings, with the setting's state beside it.
private struct SettingsLink: View {
    let title: String
    let value: String?
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack {
                Text(title)
                    .foregroundStyle(Color.primary)
                Spacer()
                if let value {
                    // A Color, not a hierarchical style: in a button that would take the tint.
                    Text(value)
                        .foregroundStyle(Color.secondary)
                }
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.tertiary)
            }
        }
    }
}

/// What iOS currently allows mem to do. Each is `nil` until read.
private struct DeviceStatus {
    var location: String?
    var timeSensitive: String?
    var backgroundRefresh: String?

    @MainActor
    static func current() async -> DeviceStatus {
        let notifications = await UNUserNotificationCenter.current().notificationSettings()
        var status = DeviceStatus()
        switch CLLocationManager().authorizationStatus {
        case .authorizedAlways: status.location = "Always"
        case .authorizedWhenInUse: status.location = "While Using"
        case .denied, .restricted: status.location = "Off"
        default: status.location = "Not Asked"
        }
        if notifications.authorizationStatus == .denied {
            status.timeSensitive = "Notifications Off"
        } else {
            status.timeSensitive = notifications.timeSensitiveSetting == .enabled ? "On" : "Off"
        }
        #if os(iOS)
            status.backgroundRefresh =
                UIApplication.shared.backgroundRefreshStatus == .available ? "On" : "Off"
        #endif
        return status
    }
}

/// Light, dark or following the system. Applied to every window, so sheets and the toast
/// window match too.
public enum Appearance {
    public static let key = "appearance"
    public static let system = "system"
    static let light = "light"
    static let dark = "dark"

    @MainActor
    public static func apply(_ value: String) {
        #if os(macOS)
            switch value {
            case light: NSApp.appearance = NSAppearance(named: .aqua)
            case dark: NSApp.appearance = NSAppearance(named: .darkAqua)
            default: NSApp.appearance = nil
            }
        #else
            let style: UIUserInterfaceStyle
            switch value {
            case light: style = .light
            case dark: style = .dark
            default: style = .unspecified
            }
            for scene in UIApplication.shared.connectedScenes {
                for window in (scene as? UIWindowScene)?.windows ?? [] {
                    window.overrideUserInterfaceStyle = style
                }
            }
        #endif
    }
}

enum TimeZoneText {
    /// The city in a zone's identifier, as people name zones: "Melbourne" for Australia/Melbourne.
    static func city(_ timeZone: TimeZone?) -> String {
        guard let identifier = timeZone?.identifier else { return "" }
        return identifier.split(separator: "/").last.map {
            $0.replacingOccurrences(of: "_", with: " ")
        } ?? identifier
    }

    /// Where the city is, from the rest of the identifier: "America, Argentina".
    static func region(_ timeZone: TimeZone) -> String {
        timeZone.identifier.split(separator: "/").dropLast()
            .map { $0.replacingOccurrences(of: "_", with: " ") }
            .joined(separator: ", ")
    }

    static func offset(_ timeZone: TimeZone, at date: Date = Date()) -> String {
        let seconds = timeZone.secondsFromGMT(for: date)
        let sign = seconds < 0 ? "-" : "+"
        let hours = abs(seconds) / 3600
        let minutes = abs(seconds) % 3600 / 60
        if minutes == 0 {
            return "GMT\(sign)\(hours)"
        }
        return "GMT\(sign)\(hours):\(String(format: "%02d", minutes))"
    }
}

private struct TimeZonePicker: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    var body: some View {
        let device = AppModel.deviceTimeZone
        List {
            if query.isEmpty, device.identifier != model.timeZone.identifier {
                Section("iPhone") {
                    row(device)
                }
            }
            Section {
                ForEach(zones, id: \.identifier) { zone in
                    row(zone)
                }
            }
        }
        .searchable(text: $query, prompt: "City or region")
        .navigationTitle("Time Zone")
        .inlineNavigationTitle()
    }

    private var zones: [TimeZone] {
        TimeZone.knownTimeZoneIdentifiers.compactMap(TimeZone.init(identifier:))
            .filter { query.isEmpty || $0.identifier.localizedStandardContains(query) }
            .sorted {
                TimeZoneText.city($0).localizedStandardCompare(TimeZoneText.city($1))
                    == .orderedAscending
            }
    }

    private func row(_ zone: TimeZone) -> some View {
        Button {
            model.chooseTimeZone(zone)
            dismiss()
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(TimeZoneText.city(zone))
                        .foregroundStyle(Color.primary)
                    Text(TimeZoneText.region(zone))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Text(TimeZoneText.offset(zone))
                    .foregroundStyle(.secondary)
                if zone.identifier == model.timeZone.identifier {
                    Image(systemName: "checkmark")
                        .foregroundStyle(Theme.accent)
                }
            }
        }
    }
}

private struct PlacesView: View {
    @Environment(AppModel.self) private var model
    @State private var deleting: PlaceItem?

    var body: some View {
        List {
            ForEach(model.places) { place in
                VStack(alignment: .leading, spacing: 2) {
                    Text(place.name)
                    if let address = place.address {
                        Text(address)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    Text(
                        Measurement(value: Double(place.radiusM), unit: UnitLength.meters),
                        format: .measurement(width: .abbreviated, usage: .road)
                    )
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .swipeActions {
                    Button("Delete", systemImage: "trash") { deleting = place }
                        .labelStyle(.iconOnly)
                        .tint(.red)
                }
            }
        }
        .overlay {
            if model.places.isEmpty {
                ContentUnavailableView(
                    "No saved locations", systemImage: "mappin.and.ellipse",
                    description: Text("Places you set location reminders for show up here."))
            }
        }
        .confirmationDialog(
            "Delete \(deleting?.name ?? "")?",
            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
            titleVisibility: .visible, presenting: deleting
        ) { place in
            Button("Delete Location", role: .destructive) { model.deletePlace(place.id) }
        } message: { place in
            Text(Self.deleteMessage(model.reminderCount(atPlace: place.id)))
        }
        .navigationTitle("Saved Locations")
        .inlineNavigationTitle()
    }

    private static func deleteMessage(_ count: Int) -> String {
        switch count {
        case 0: "No reminders use it."
        case 1: "Its 1 reminder will be deleted too."
        default: "Its \(count) reminders will be deleted too."
        }
    }
}
