import Foundation
import Testing

@testable import MemKit

@Suite("Archiving a category")
struct ArchiveTests {
    let base = FocusProfilesTests()

    var now: Date { base.base.now }
    var melbourne: TimeZone { base.base.melbourne }

    /// Home, with Garden beneath it, archived, and no profile active.
    func archivedHome() throws -> MemStore {
        let store = try base.seeded()
        try store.setArchived(categoryId: "home", true)
        return store
    }

    @Test("leaves its tasks, and those beneath it, out of Today")
    func today() throws {
        let store = try archivedHome()
        let focus = try store.focus(profileId: nil)

        let ids = try store.today(now: now, timeZone: melbourne, focus: focus).map(\.id)

        #expect(ids == ["t-work"])
    }

    @Test("leaves them out of Upcoming and search")
    func upcomingAndSearch() throws {
        let store = try archivedHome()
        let focus = try store.focus(profileId: nil)

        let upcoming = try store.upcoming(now: now, timeZone: melbourne, focus: focus)
        #expect(upcoming.flatMap(\.tasks).map(\.id) == ["t-work"])
        #expect(try store.search("t-", focus: focus).map(\.id) == ["t-work"])
    }

    @Test("stops their alarms")
    func alarms() throws {
        let store = try archivedHome()
        try base.alarm(store, "a-garden", task: "t-garden", at: "15:00")
        try base.alarm(store, "a-work", task: "t-work", at: "15:00")
        let focus = try store.focus(profileId: nil)

        let scheduled = try store.upcomingAlarms(now: now, timeZone: melbourne, focus: focus)

        #expect(scheduled.map(\.alarmId) == ["a-work"])
    }

    @Test("doesn't hold their alarms for when a focus profile ends")
    func notHeld() throws {
        let store = try archivedHome()
        try base.alarm(store, "a-garden", task: "t-garden", at: "11:00")
        let focus = try base.profile(store, hiding: ["home"])

        let held = try store.heldAlarms(
            by: focus, after: now, through: now.addingTimeInterval(2 * 60 * 60),
            timeZone: melbourne)

        #expect(held.isEmpty)
    }

    @Test("brings back the same tree when unarchived")
    func unarchive() throws {
        let store = try archivedHome()

        try store.setArchived(categoryId: "home", false)

        let categories = try store.categories()
        #expect(categories.first { $0.id == "garden" }?.parentId == "home")
        #expect(categories.allSatisfy { !$0.isArchived })
        #expect(try store.focus(profileId: nil) == .none)
    }

    @Test("keeps a sub-category archived on its own when the parent comes back")
    func childKeepsItsOwn() throws {
        let store = try archivedHome()
        try store.setArchived(categoryId: "garden", true)

        try store.setArchived(categoryId: "home", false)

        #expect(try store.focus(profileId: nil).archivedCategoryIds == ["garden"])
    }

    @Test("leaves the Inbox alone")
    func inbox() throws {
        let store = try base.seeded()

        try store.setArchived(categoryId: "inbox", true)

        #expect(try store.categories().first { $0.isInbox }?.isArchived == false)
        #expect(try store.pendingOperations().allSatisfy { $0.rowId != "inbox" })
    }
}
