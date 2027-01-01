#if DEBUG
    import Foundation
    import MemKit

    /// Sample data for SwiftUI previews and for running the app with `-demo`, without a server.
    extension AppModel {
        static func demo() -> AppModel {
            let clock = HybridClock(nodeId: "demo")
            let store = try! MemStore.inMemory(clock: clock)
            let today = Date().formatted(.iso8601.year().month().day())
            let yesterday = Date().addingTimeInterval(-86_400)
                .formatted(.iso8601.year().month().day())
            func category(_ id: String, _ name: String, parent: String? = nil, _ position: String)
                -> SyncedRow
            {
                SyncedRow(
                    entity: .category, id: id,
                    fields: [
                        "name": .string(name), "parentId": parent.map(JSONValue.string) ?? .null,
                        "position": .string(position), "isInbox": .bool(id == "inbox"),
                        "deletedAt": .null,
                    ], fieldClocks: [:], seq: "1")
            }
            func task(
                _ id: String, _ title: String, _ categoryId: String, priority: Int = 3,
                doDate: String? = nil, deadline: String? = nil, _ position: String
            ) -> SyncedRow {
                let date = { (day: String?) -> JSONValue in
                    guard let day else { return .null }
                    return .object(["kind": .string("floatingDate"), "date": .string(day)])
                }
                return SyncedRow(
                    entity: .task, id: id,
                    fields: [
                        "title": .string(title), "categoryId": .string(categoryId),
                        "priority": .number(Double(priority)), "position": .string(position),
                        "doDate": date(doDate), "deadline": date(deadline),
                        "completedAt": .null, "deletedAt": .null,
                    ], fieldClocks: [:], seq: "2")
            }
            try! store.apply(serverRows: [
                category("inbox", "Inbox", "a0"),
                category("work", "Work", "a1"),
                category("reports", "Reports", parent: "work", "a0"),
                category("home", "Home", "a2"),
                category("garden", "Garden", parent: "home", "a0"),
                task(
                    "t1", "Send the quarterly report", "reports", priority: 1, doDate: today, "a0"),
                task("t2", "Book the plumber", "home", priority: 2, deadline: yesterday, "a0"),
                task("t3", "Review pull requests", "work", doDate: today, "a0"),
                task("t4", "Water the tomatoes", "garden", doDate: today, "a0"),
                task("t5", "Call Sam back", "inbox", priority: 4, doDate: today, "a0"),
                task("t6", "Plan the team offsite", "work", "a1"),
            ])
            return AppModel(
                store: store, parser: try? TaskParser(), preferences: .shared,
                tokens: DemoTokens(), demo: true)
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
