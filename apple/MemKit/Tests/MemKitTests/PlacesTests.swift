import Foundation
import Testing

@testable import MemKit

@Suite("Places")
struct PlacesTests {
    let base = AgendaTests()

    @Test("saves a place and reads it back")
    func roundTrip() throws {
        let store = try base.store()

        let id = try store.addPlace(
            name: "Home", address: "1 Main St", latitude: -37.8, longitude: 144.9, radiusM: 150)

        let place = try #require(try store.places().first)
        #expect(place.id == id)
        #expect(place.name == "Home")
        #expect(place.address == "1 Main St")
        #expect(place.latitude == -37.8)
        #expect(place.longitude == 144.9)
        #expect(place.radiusM == 150)
    }

    @Test("lists places by name, ignoring case")
    func ordering() throws {
        let store = try base.store()
        for name in ["work", "Gym", "home"] {
            try store.addPlace(name: name, address: nil, latitude: 0, longitude: 0, radiusM: 100)
        }

        #expect(try store.places().map(\.name) == ["Gym", "home", "work"])
    }

    @Test("changes a saved place's radius, and only that field")
    func radius() throws {
        let store = try base.store()
        let id = try store.addPlace(
            name: "Home", address: nil, latitude: 0, longitude: 0, radiusM: 150)
        try store.removeOperations(try store.pendingOperations().map(\.outboxId))

        try store.setPlaceRadius(id: id, radiusM: 400)

        #expect(try store.places().first?.radiusM == 400)
        #expect(try store.pendingOperations().first?.fields == ["radiusM": .number(400)])
    }

    @Suite("Outside the server's limits")
    struct Limits {
        let base = AgendaTests()

        @Test(
            "holds the radius to what the server accepts",
            arguments: [(10, 50), (100, 100), (9000, 5000)])
        func radius(asked: Int, saved: Int) throws {
            let store = try base.store()

            try store.addPlace(
                name: "Spot", address: nil, latitude: 0, longitude: 0, radiusM: asked)

            #expect(try store.places().first?.radiusM == saved)
        }

        @Test("cuts a long name and leaves an empty address out")
        func text() throws {
            let store = try base.store()

            try store.addPlace(
                name: String(repeating: "a", count: 150), address: "", latitude: 0, longitude: 0,
                radiusM: 100)

            let operation = try #require(try store.pendingOperations().first)
            #expect(operation.fields["name"]?.stringValue?.count == 100)
            #expect(operation.fields["address"] == nil)
        }
    }
}
