import Foundation

/// A named spot that location reminders go off at, read from its synced row.
public struct PlaceItem: Identifiable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var address: String?
    public var latitude: Double
    public var longitude: Double
    public var radiusM: Int

    public init?(row: SyncedRow) {
        guard row.entity == .place, !row.isDeleted,
            let name = row.fields["name"]?.stringValue,
            case .number(let latitude) = row.fields["latitude"],
            case .number(let longitude) = row.fields["longitude"],
            let radiusM = row.fields["radiusM"]?.intValue
        else {
            return nil
        }
        id = row.id
        self.name = name
        address = row.fields["address"]?.stringValue
        self.latitude = latitude
        self.longitude = longitude
        self.radiusM = radiusM
    }
}

extension MemStore {
    /// Limits the server holds places to.
    public enum PlaceLimits {
        public static let nameLength = 100
        public static let addressLength = 500
        /// Geofences smaller than this fire unreliably; larger ones fire too far away to help.
        public static let radiusM = 50...5000
    }

    /// Every saved place, by name.
    public func places() throws -> [PlaceItem] {
        try rows(.place).compactMap(PlaceItem.init(row:))
            .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    /// Saves a place for location reminders. Returns its ID. The name and address are cut to the
    /// lengths the server accepts, and the radius is held to the range it accepts.
    @discardableResult
    public func addPlace(
        name: String, address: String?, latitude: Double, longitude: Double, radiusM: Int,
        id: String = UUID().uuidString.lowercased()
    ) throws -> String {
        var fields: [String: JSONValue] = [
            "name": .string(String(name.prefix(PlaceLimits.nameLength))),
            "latitude": .number(latitude),
            "longitude": .number(longitude),
            "radiusM": .number(Double(Self.clamped(radiusM))),
        ]
        if let address, !address.isEmpty {
            fields["address"] = .string(String(address.prefix(PlaceLimits.addressLength)))
        }
        try write(.place, id: id, fields: fields)
        return id
    }

    /// Changes how close counts as being at a place, held to the range the server accepts.
    public func setPlaceRadius(id: String, radiusM: Int) throws {
        try write(.place, id: id, fields: ["radiusM": .number(Double(Self.clamped(radiusM)))])
    }

    private static func clamped(_ radiusM: Int) -> Int {
        min(max(radiusM, PlaceLimits.radiusM.lowerBound), PlaceLimits.radiusM.upperBound)
    }
}
