import Foundation
import Testing

@testable import MemKit

@Suite("Location alarms")
struct LocationAlarmTests {
    let base = TodayTests()

    func store() throws -> MemStore {
        let store = try base.store()
        try base.category(store, "home", "Home", position: "a0")
        try base.category(store, "work", "Work", position: "a1")
        try base.task(store, "t-milk", category: "home", position: "a0", doDate: nil)
        try base.task(store, "t-report", category: "work", position: "a0", doDate: nil)
        return store
    }

    func place(_ store: MemStore, _ name: String, latitude: Double, longitude: Double) throws
        -> String
    {
        try store.addPlace(
            name: name, address: nil, latitude: latitude, longitude: longitude, radiusM: 100)
    }

    @Suite("Watching")
    struct Watching {
        let base = LocationAlarmTests()

        @Test("watches only places with a location alarm on an open task")
        func wanted() throws {
            let store = try base.store()
            let shop = try base.place(store, "Shop", latitude: -37.81, longitude: 144.96)
            let gym = try base.place(store, "Gym", latitude: -37.82, longitude: 144.97)
            _ = try base.place(store, "Unused", latitude: -37.83, longitude: 144.98)
            try store.addAlarm(taskId: "t-milk", trigger: .location(placeId: shop, onArrival: true))
            try store.addAlarm(
                taskId: "t-report", trigger: .location(placeId: gym, onArrival: true))
            try store.complete(taskId: "t-report")

            #expect(try store.watchedPlaces().map(\.name) == ["Shop"])
        }

        @Test("keeps the nearest places when there are more than iOS allows")
        func nearest() throws {
            let store = try base.store()
            // Melbourne, Sydney and Perth, watched from Canberra.
            for (name, latitude, longitude) in [
                ("Melbourne", -37.81, 144.96), ("Sydney", -33.87, 151.21),
                ("Perth", -31.95, 115.86),
            ] {
                let id = try base.place(store, name, latitude: latitude, longitude: longitude)
                try store.addAlarm(
                    taskId: "t-milk", trigger: .location(placeId: id, onArrival: true))
            }

            let watched = try store.watchedPlaces(latitude: -35.28, longitude: 149.13, limit: 2)

            #expect(watched.map(\.name) == ["Sydney", "Melbourne"])
        }
    }

    @Suite("Crossing")
    struct Crossing {
        let base = LocationAlarmTests()

        @Test("sets off the arrival alarms at a place on arriving, not the leaving ones")
        func arriving() throws {
            let store = try base.store()
            let shop = try base.place(store, "Shop", latitude: 0, longitude: 0)
            let arrive = try store.addAlarm(
                taskId: "t-milk", trigger: .location(placeId: shop, onArrival: true))
            try store.addAlarm(
                taskId: "t-report", trigger: .location(placeId: shop, onArrival: false))

            let firings = try store.locationFirings(at: shop, .arrived)

            #expect(firings.map(\.alarmId) == [arrive])
            #expect(firings.first?.place.name == "Shop")
        }

        @Test("holds back alarms on tasks the focus hides")
        func focus() throws {
            let store = try base.store()
            let shop = try base.place(store, "Shop", latitude: 0, longitude: 0)
            try store.addAlarm(
                taskId: "t-report", trigger: .location(placeId: shop, onArrival: true))
            let profile = try store.addFocusProfile(
                name: "Home", hiddenCategoryIds: ["work"], notifyOnActivate: false)

            let firings = try store.locationFirings(
                at: shop, .arrived, focus: try store.focus(profileId: profile))

            #expect(firings.isEmpty)
        }
    }

    @Suite("Region states")
    struct States {
        @Test("treats the first reading for a place as where the phone is, not a crossing")
        func first() {
            var states = RegionStates()

            #expect(states.record("home", inside: true) == nil)
        }

        @Test("reports arriving and leaving once the phone's position is known")
        func crossings() {
            var states = RegionStates()
            _ = states.record("home", inside: false)

            #expect(states.record("home", inside: true) == .arrived)
            #expect(states.record("home", inside: true) == nil)
            #expect(states.record("home", inside: false) == .left)
        }

        @Test("starts afresh for a place watched again")
        func forgotten() {
            var states = RegionStates()
            _ = states.record("home", inside: false)

            states.keep(only: [])

            #expect(states.record("home", inside: true) == nil)
        }
    }
}
