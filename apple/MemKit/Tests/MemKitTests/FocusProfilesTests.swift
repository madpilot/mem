import Foundation
import Testing

@testable import MemKit

@Suite("Focus profiles")
struct FocusProfilesTests {
    let base = TodayTests()

    /// Home has Garden beneath it. Each category holds one task for today.
    func seeded() throws -> MemStore {
        let store = try base.store()
        try base.category(store, "inbox", "Inbox", position: "a0", inbox: true)
        try base.category(store, "home", "Home", position: "a1")
        try base.category(store, "work", "Work", position: "a2")
        try base.category(store, "garden", "Garden", parent: "home", position: "a0")
        for (task, category) in [("t-home", "home"), ("t-work", "work"), ("t-garden", "garden")] {
            try base.task(
                store, task, category: category, position: "a0",
                doDate: .floatingDate(date: "2026-12-31"))
        }
        return store
    }

    func profile(_ store: MemStore, hiding ids: [String]) throws -> Focus {
        let id = try store.addFocusProfile(
            name: "Work", hiddenCategoryIds: ids, notifyOnActivate: false)
        return try store.focus(profileId: id)
    }

    func alarm(_ store: MemStore, _ id: String, task: String, at time: String) throws {
        try store.apply(serverRows: [
            SyncedRow(
                entity: .alarm, id: id,
                fields: [
                    "taskId": .string(task), "isPriority": .bool(false),
                    "kind": .string("absolute"),
                    "at": try JSONValue(
                        encoding: TaskDate.floatingDateTime(date: "2026-12-31", time: time)),
                    "snoozedUntil": .null, "deletedAt": .null,
                ], fieldClocks: [:], seq: "3")
        ])
    }

    @Suite("Editing")
    struct Editing {
        let base = FocusProfilesTests()

        @Test("saves a profile and lists profiles by name")
        func add() throws {
            let store = try base.seeded()

            try store.addFocusProfile(
                name: "Work", hiddenCategoryIds: ["home"], notifyOnActivate: true)
            try store.addFocusProfile(
                name: "driving", hiddenCategoryIds: [], notifyOnActivate: false)

            let profiles = try store.focusProfiles()
            #expect(profiles.map(\.name) == ["driving", "Work"])
            #expect(profiles[1].hiddenCategoryIds == ["home"])
            #expect(profiles[1].notifyOnActivate)
        }

        @Test("writes only the fields that changed")
        func edit() throws {
            let store = try base.seeded()
            let id = try store.addFocusProfile(
                name: "Work", hiddenCategoryIds: ["home"], notifyOnActivate: false)
            let before = try #require(try store.rows(.focusProfile).first).fieldClocks

            try store.editFocusProfile(
                id: id, name: "Work", hiddenCategoryIds: ["home", "garden"], notifyOnActivate: false
            )

            let after = try #require(try store.rows(.focusProfile).first).fieldClocks
            #expect(after["name"] == before["name"])
            #expect(after["hiddenCategoryIds"] != before["hiddenCategoryIds"])
            #expect(try store.focusProfiles().first?.hiddenCategoryIds == ["home", "garden"])
        }

        @Test("finds a taken name, ignoring case")
        func nameTaken() throws {
            let store = try base.seeded()
            let id = try store.addFocusProfile(
                name: "Work", hiddenCategoryIds: [], notifyOnActivate: false)

            #expect(try store.focusProfileNameTaken("work", except: nil))
            #expect(try !store.focusProfileNameTaken("work", except: id))
        }
    }

    @Suite("With a profile active")
    struct Active {
        let base = FocusProfilesTests()

        @Test("hides a category's tasks, and its descendants' tasks, from Today")
        func today() throws {
            let store = try base.seeded()
            let focus = try base.profile(store, hiding: ["home"])

            let ids = try store.today(
                now: base.base.now, timeZone: base.base.melbourne, focus: focus
            )
            .map(\.id)

            #expect(ids == ["t-work"])
            #expect(focus.hiddenCategoryIds == ["home", "garden"])
        }

        @Test("hides them from Upcoming and search")
        func upcomingAndSearch() throws {
            let store = try base.seeded()
            let focus = try base.profile(store, hiding: ["work"])

            let upcoming = try store.upcoming(
                now: base.base.now, timeZone: base.base.melbourne, focus: focus)
            #expect(upcoming.flatMap(\.tasks).map(\.id).sorted() == ["t-garden", "t-home"])
            #expect(
                try store.search("t-", focus: focus).map(\.id).sorted() == ["t-garden", "t-home"])
        }

        @Test("holds back alarms on hidden tasks")
        func alarms() throws {
            let store = try base.seeded()
            try base.alarm(store, "a-home", task: "t-home", at: "15:00")
            try base.alarm(store, "a-work", task: "t-work", at: "15:00")
            let focus = try base.profile(store, hiding: ["home"])

            let scheduled = try store.upcomingAlarms(
                now: base.base.now, timeZone: base.base.melbourne, focus: focus)

            #expect(scheduled.map(\.alarmId) == ["a-work"])
        }

        @Test("ignores a hidden category that's been deleted")
        func deletedCategory() throws {
            let store = try base.seeded()
            let focus = try base.profile(store, hiding: ["gone", "work"])

            #expect(focus.hiddenCategoryIds == ["work"])
        }

        @Test("hides nothing once the profile is deleted")
        func deletedProfile() throws {
            let store = try base.seeded()
            let id = try store.addFocusProfile(
                name: "Work", hiddenCategoryIds: ["home"], notifyOnActivate: false)

            try store.delete(.focusProfile, id: id)

            #expect(try store.focus(profileId: id) == .none)
        }
    }

    @Suite("When the profile ends")
    struct Ended {
        let base = FocusProfilesTests()

        @Test("delivers the alarms it held back that came due meanwhile")
        func held() throws {
            let store = try base.seeded()
            try base.alarm(store, "a-early", task: "t-home", at: "09:00")
            try base.alarm(store, "a-during", task: "t-home", at: "11:00")
            try base.alarm(store, "a-later", task: "t-home", at: "15:00")
            try base.alarm(store, "a-shown", task: "t-work", at: "11:00")
            let focus = try base.profile(store, hiding: ["home"])
            let now = base.base.now

            let held = try store.heldAlarms(
                by: focus, after: now, through: now.addingTimeInterval(2 * 60 * 60),
                timeZone: base.base.melbourne)

            #expect(held.map(\.alarmId) == ["a-during"])
        }
    }

    @Suite("Summary")
    struct Summary {
        let base = FocusProfilesTests()

        @Test("counts Today's tasks and names their top-level categories in order")
        func summary() throws {
            let store = try base.seeded()
            let today = try store.today(now: base.base.now, timeZone: base.base.melbourne)

            #expect(
                Focus.summary(of: today, categories: try store.categories())
                    == "3 tasks for Today in Home and Work")
        }

        @Test("says when nothing is left")
        func empty() {
            #expect(Focus.summary(of: [], categories: []) == "Nothing left for Today")
        }
    }
}
