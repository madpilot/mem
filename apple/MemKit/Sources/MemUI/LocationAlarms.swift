#if os(iOS)
    import CoreLocation
    import MemKit

    /// Watches the places that location alarms use, and reports crossing into or out of one.
    ///
    /// iOS relaunches the app in the background to report a crossing, so this is set up as the
    /// app starts, before anything else asks for it.
    @MainActor
    final class LocationAlarms: NSObject, CLLocationManagerDelegate {
        private let preferences: Preferences
        private let onCrossing: (String, Crossing) -> Void
        /// Called when the phone has moved far enough that a different set of places may be
        /// nearest.
        private let onMove: () -> Void
        private let manager = CLLocationManager()
        private var monitor: CLMonitor?
        /// Holding a session keeps Always access, which watching places needs while mem isn't
        /// open. Creating it asks for that access if it hasn't been given.
        private var session: CLServiceSession?
        private var events: Task<Void, Never>?
        /// Updates run one at a time, so two reloads in quick succession can't interleave their
        /// adds and removes.
        private var updating: Task<Void, Never>?
        private var watched: [PlaceItem]?

        init(
            preferences: Preferences, onCrossing: @escaping (String, Crossing) -> Void,
            onMove: @escaping () -> Void
        ) {
            self.preferences = preferences
            self.onCrossing = onCrossing
            self.onMove = onMove
            super.init()
            manager.delegate = self
        }

        /// Where the phone was last seen, for choosing the nearest places.
        var lastLocation: CLLocationCoordinate2D? { manager.location?.coordinate }

        /// Watches `places` and nothing else. Location services run only while there's a place
        /// to watch.
        func watch(_ places: [PlaceItem]) {
            // Every reload asks, and most change nothing.
            guard places != watched else { return }
            watched = places
            let previous = updating
            updating = Task {
                await previous?.value
                await apply(places)
            }
        }

        private func apply(_ places: [PlaceItem]) async {
            var states = preferences.regionStates
            states.keep(only: Set(places.map(\.id)))
            preferences.regionStates = states
            guard !places.isEmpty else {
                if let monitor {
                    for id in await monitor.identifiers {
                        await monitor.remove(id)
                    }
                }
                manager.stopMonitoringSignificantLocationChanges()
                session?.invalidate()
                session = nil
                return
            }
            if session == nil {
                session = CLServiceSession(authorization: .always)
            }
            let monitor = await start()
            manager.startMonitoringSignificantLocationChanges()
            let wanted = Dictionary(uniqueKeysWithValues: places.map { ($0.id, $0) })
            for id in await monitor.identifiers {
                let condition =
                    await monitor.record(for: id)?.condition
                    as? CLMonitor.CircularGeographicCondition
                if let place = wanted[id], let condition, Self.matches(condition, place) {
                    continue
                }
                await monitor.remove(id)
            }
            let watched = Set(await monitor.identifiers)
            for place in places where !watched.contains(place.id) {
                await monitor.add(
                    CLMonitor.CircularGeographicCondition(
                        center: CLLocationCoordinate2D(
                            latitude: place.latitude, longitude: place.longitude),
                        radius: CLLocationDistance(place.radiusM)),
                    identifier: place.id)
            }
        }

        private func start() async -> CLMonitor {
            if let monitor {
                return monitor
            }
            // The name is fixed: iOS keeps a monitor's places across launches under its name.
            let monitor = await CLMonitor("places")
            self.monitor = monitor
            events = Task { [weak self] in
                do {
                    for try await event in await monitor.events {
                        self?.handle(event)
                    }
                } catch {}
            }
            return monitor
        }

        private func handle(_ event: CLMonitor.Event) {
            let inside: Bool
            switch event.state {
            case .satisfied: inside = true
            case .unsatisfied: inside = false
            default: return
            }
            var states = preferences.regionStates
            let crossing = states.record(event.identifier, inside: inside)
            preferences.regionStates = states
            if let crossing {
                onCrossing(event.identifier, crossing)
            }
        }

        /// A place whose centre or radius has been edited needs watching afresh.
        private static func matches(
            _ condition: CLMonitor.CircularGeographicCondition, _ place: PlaceItem
        ) -> Bool {
            condition.radius == CLLocationDistance(place.radiusM)
                && condition.center.latitude == place.latitude
                && condition.center.longitude == place.longitude
        }

        nonisolated func locationManager(
            _ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]
        ) {
            Task { @MainActor in onMove() }
        }
    }
#endif
