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

/// Going into or out of a place's circle.
public enum Crossing: Equatable, Sendable {
    case arrived
    case left
}

/// Whether the phone was last inside each watched place, so a reading is only a crossing when it
/// differs. The first reading for a place only sets where the phone is: a place added while
/// you're already inside it shouldn't announce an arrival.
public struct RegionStates: Codable, Equatable, Sendable {
    public var inside: [String: Bool]

    public init(inside: [String: Bool] = [:]) {
        self.inside = inside
    }

    public mutating func record(_ placeId: String, inside now: Bool) -> Crossing? {
        let before = inside[placeId]
        inside[placeId] = now
        guard let before, before != now else { return nil }
        return now ? .arrived : .left
    }

    /// Forgets places no longer watched, so watching one again starts afresh.
    public mutating func keep(only placeIds: Set<String>) {
        inside = inside.filter { placeIds.contains($0.key) }
    }
}

/// A location alarm to announce now, on crossing into or out of its place.
public struct LocationFiring: Equatable, Sendable {
    public var alarmId: String
    public var task: TaskItem
    public var place: PlaceItem
    public var crossing: Crossing
}

extension MemStore {
    /// iOS watches at most 20 regions for an app.
    public static let regionLimit = 20

    /// The places to watch: those with a location alarm on an open task, nearest to `latitude`
    /// and `longitude` first when they're known, up to the limit iOS allows.
    public func watchedPlaces(
        latitude: Double? = nil, longitude: Double? = nil, limit: Int = regionLimit
    ) throws -> [PlaceItem] {
        let open = Set(try tasks().filter { !$0.isCompleted }.map(\.id))
        var wanted = Set<String>()
        for alarm in try alarms() where open.contains(alarm.taskId) {
            if case .location(let placeId, _) = alarm.trigger {
                wanted.insert(placeId)
            }
        }
        var places = try places().filter { wanted.contains($0.id) }
        if let latitude, let longitude {
            places.sort {
                Self.distance($0.latitude, $0.longitude, latitude, longitude)
                    < Self.distance($1.latitude, $1.longitude, latitude, longitude)
            }
        }
        return Array(places.prefix(limit))
    }

    /// The location alarms a crossing sets off: those on open tasks the focus shows, at `placeId`,
    /// for arriving or leaving to match.
    public func locationFirings(at placeId: String, _ crossing: Crossing, focus: Focus = .none)
        throws -> [LocationFiring]
    {
        guard let place = try places().first(where: { $0.id == placeId }) else { return [] }
        let tasks = Dictionary(
            uniqueKeysWithValues: try tasks().filter { !$0.isCompleted && focus.shows($0) }.map {
                ($0.id, $0)
            })
        return try alarms().compactMap { alarm in
            guard case .location(let id, let onArrival) = alarm.trigger, id == placeId,
                onArrival == (crossing == .arrived), let task = tasks[alarm.taskId]
            else { return nil }
            return LocationFiring(alarmId: alarm.id, task: task, place: place, crossing: crossing)
        }
    }

    /// Great-circle distance in metres. Close enough for ranking places by how near they are.
    static func distance(_ lat1: Double, _ lon1: Double, _ lat2: Double, _ lon2: Double) -> Double {
        let radians = Double.pi / 180
        let dLat = (lat2 - lat1) * radians
        let dLon = (lon2 - lon1) * radians
        let a =
            sin(dLat / 2) * sin(dLat / 2)
            + cos(lat1 * radians) * cos(lat2 * radians) * sin(dLon / 2) * sin(dLon / 2)
        return 6_371_000 * 2 * atan2(sqrt(a), sqrt(1 - a))
    }
}
