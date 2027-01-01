#if DEBUG
    import Foundation
    import MemKit

    /// Sample data for SwiftUI previews and for running the app with `-demo`, without a server.
    extension AppModel {
        static func demo() -> AppModel {
            let clock = HybridClock(nodeId: "demo")
            let store = try! MemStore.inMemory(clock: clock)
            let today = Date().formatted(.iso8601.year().month().day())
            let day = { (offset: Double) in
                Date().addingTimeInterval(offset * 86_400).formatted(.iso8601.year().month().day())
            }
            let yesterday = day(-1)
            func category(
                _ id: String, _ name: String, parent: String? = nil, archived: Bool = false,
                _ position: String
            ) -> SyncedRow {
                SyncedRow(
                    entity: .category, id: id,
                    fields: [
                        "name": .string(name), "parentId": parent.map(JSONValue.string) ?? .null,
                        "position": .string(position), "isInbox": .bool(id == "inbox"),
                        "archivedAt": archived ? .string(Instant.format(Date())) : .null,
                        "deletedAt": .null,
                    ], fieldClocks: [:], seq: "1")
            }
            func task(
                _ id: String, _ title: String, _ categoryId: String, priority: Int = 3,
                doDate: String? = nil, deadline: String? = nil, notes: String? = nil,
                parent: String? = nil, done: Bool = false, _ position: String
            ) -> SyncedRow {
                let date = { (day: String?) -> JSONValue in
                    guard let day else { return .null }
                    return .object(["kind": .string("floatingDate"), "date": .string(day)])
                }
                return SyncedRow(
                    entity: .task, id: id,
                    fields: [
                        "title": .string(title), "categoryId": .string(categoryId),
                        "notes": notes.map(JSONValue.string) ?? .null,
                        "priority": .number(Double(priority)), "position": .string(position),
                        "doDate": date(doDate), "deadline": date(deadline),
                        "parentTaskId": parent.map(JSONValue.string) ?? .null,
                        "completedAt": done ? .string(Instant.format(Date())) : .null,
                        "deletedAt": .null,
                    ], fieldClocks: [:], seq: "2")
            }
            try! store.apply(serverRows: [
                category("inbox", "Inbox", "a0"),
                category("work", "Work", "a1"),
                category("reports", "Reports", parent: "work", "a0"),
                category("home", "Home", "a2"),
                category("garden", "Garden", parent: "home", "a0"),
                category("renovation", "Renovation", archived: true, "a3"),
                task(
                    "t1", "Send the quarterly report", "reports", priority: 1, doDate: today, "a0"),
                task("t2", "Book the plumber", "home", priority: 2, deadline: yesterday, "a0"),
                task("t3", "Review pull requests", "work", doDate: today, "a0"),
                task("t30", "Reply to the strata email", "home", doDate: yesterday, "a3"),
                task("t4", "Water the tomatoes", "garden", doDate: today, "a0"),
                task("t5", "Call Sam back", "inbox", priority: 4, doDate: today, "a0"),
                task("t-reno", "Choose the tiles", "renovation", doDate: today, "a0"),
                task(
                    "t6", "Plan the team offsite", "work",
                    notes: "Venue, agenda and a budget for dinner", "a1"),
                task("t7", "Renew the car registration", "home", deadline: day(3), "a1"),
                task("t8", "Prune the roses", "garden", priority: 4, doDate: day(1), "a1"),
                task(
                    "t9", "Draft the annual plan", "reports", priority: 2, doDate: day(1),
                    notes: "Start from last year's goals", "a1"),
                task("t10", "Pick up the dry cleaning", "inbox", "a1"),
                task("t11", "Book a venue", "work", parent: "t6", done: true, "a0"),
                task("t12", "Draft the agenda", "work", doDate: today, parent: "t6", "a1"),
                task("t13", "Set a dinner budget", "work", parent: "t6", "a2"),
                task("t14", "Check the sub-tasks change", "work", parent: "t3", "a0"),
                task("t15", "Check the settings change", "work", parent: "t3", "a1"),
                SyncedRow(
                    entity: .alarm, id: "a1",
                    fields: [
                        "taskId": .string("t1"), "kind": .string("relative"),
                        "anchor": .string("do"), "offsetMinutes": .number(0),
                    ], fieldClocks: [:], seq: "3"),
                SyncedRow(
                    entity: .focusProfile, id: "driving",
                    fields: [
                        "name": .string("Driving"), "hiddenCategoryIds": .array([.string("work")]),
                        "notifyOnActivate": .bool(true),
                    ], fieldClocks: [:], seq: "4"),
                SyncedRow(
                    entity: .focusProfile, id: "work",
                    fields: [
                        "name": .string("Work"), "hiddenCategoryIds": .array([.string("home")]),
                        "notifyOnActivate": .bool(false),
                    ], fieldClocks: [:], seq: "4"),
            ])
            let model = AppModel(
                store: store, parser: try? TaskParser(), preferences: .shared,
                tokens: DemoTokens(), demo: true)
            // `-demoFocus driving` shows the app as the Driving Focus would, since the simulator
            // can't turn a Focus on.
            model.applyFocus(profileId: UserDefaults.standard.string(forKey: "demoFocus"))
            return model
        }
    }

    extension AppModel {
        /// Signs in with a refresh token from the launch arguments, for checking the app against a
        /// local server without typing into the simulator:
        /// `-debugServer http://localhost:3001 -debugRefreshToken <token>`.
        static func debugSignIn(tokens: any TokenStore, preferences: Preferences) {
            let defaults = UserDefaults.standard
            // url(forKey:) would read a plain string argument as a file path.
            guard let server = defaults.string(forKey: "debugServer").flatMap(ServerAddress.parse),
                let refreshToken = defaults.string(forKey: "debugRefreshToken")
            else { return }
            try? tokens.save(
                Tokens(accessToken: "", refreshToken: refreshToken, expiresAt: .distantPast))
            preferences.server = server
        }
    }

    /// Always signed in, never refreshes.
    private struct DemoTokens: TokenStore {
        func load() throws -> Tokens? {
            Tokens(accessToken: "demo", refreshToken: "demo", expiresAt: .distantFuture)
        }
        func save(_ tokens: Tokens) throws {}
        func clear() throws {}
    }
#endif
