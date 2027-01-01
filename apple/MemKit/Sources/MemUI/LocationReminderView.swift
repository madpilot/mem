import CoreLocation
import MapKit
import MemKit
import SwiftUI

/// Picks a place for a reminder that goes off on arriving or leaving: where you are now, a saved
/// place, or an address search. A map shows the chosen place with the area that sets it off.
struct LocationReminderView: View {
    @Environment(AppModel.self) private var model
    @State private var search = PlaceSearch()
    @State private var here = CurrentPlace()
    @State private var selection: Selection?
    @State private var chosen: ChosenPlace?
    @State private var onArrival = true
    @State private var camera = MapCameraPosition.userLocation(fallback: .automatic)
    @FocusState private var searching: Bool
    let onSave: (AlarmItem.Trigger) -> Void

    @State private var radiusM = Self.defaultRadiusM

    /// About a city block: big enough for GPS drift, small enough to mean "here".
    static let defaultRadiusM = 150

    enum Selection: Equatable {
        case here
        case saved(String)
        case result(MKLocalSearchCompletion)
    }

    /// A selection with a position, ready to save and draw.
    struct ChosenPlace: Equatable {
        var selection: Selection
        var name: String
        var address: String?
        var coordinate: CLLocationCoordinate2D

        static func == (lhs: ChosenPlace, rhs: ChosenPlace) -> Bool {
            lhs.selection == rhs.selection
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            searchField
            List {
                Section {
                    row(.here, icon: "location", title: "Current Location", subtitle: hereSubtitle)
                    if search.query.isEmpty {
                        ForEach(model.places) { place in
                            row(
                                .saved(place.id), icon: "mappin", title: place.name,
                                subtitle: place.address)
                        }
                    } else {
                        ForEach(search.results, id: \.self) { result in
                            row(
                                .result(result), icon: "mappin", title: result.title,
                                subtitle: result.subtitle.isEmpty ? nil : result.subtitle)
                        }
                    }
                }
            }
            if let chosen {
                preview(chosen)
            }
        }
        .background(Color.groupedBackground)
        .navigationTitle("Location Reminders")
        .inlineNavigationTitle()
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Save", action: save)
                    .buttonStyle(.glassProminent)
                    .disabled(chosen == nil)
            }
        }
        .task {
            if let region = await here.locate() {
                search.near(region)
            }
        }
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField("Search or Enter Address", text: $search.query)
                .textFieldStyle(.plain)
                .focused($searching)
                .submitLabel(.search)
                .autocorrectionDisabled()
            if !search.query.isEmpty {
                Button("Clear", systemImage: "xmark.circle.fill") { search.query = "" }
                    .labelStyle(.iconOnly)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .glassEffect(.regular, in: .capsule)
        .padding(.horizontal)
        .padding(.vertical, 8)
    }

    private func preview(_ chosen: ChosenPlace) -> some View {
        VStack(spacing: 0) {
            HStack {
                Picker("Remind me", selection: $onArrival) {
                    Text("Arriving").tag(true)
                    Text("Leaving").tag(false)
                }
                .pickerStyle(.segmented)
                Text(Self.distance(radiusM))
                    .font(.subheadline.monospacedDigit())
                    .foregroundStyle(.secondary)
                    .frame(minWidth: 64, alignment: .trailing)
            }
            .padding()
            MapReader { proxy in
                Map(position: $camera) {
                    MapCircle(center: chosen.coordinate, radius: CLLocationDistance(radiusM))
                        .foregroundStyle(Theme.accent.opacity(0.2))
                        .stroke(Theme.accent, lineWidth: 3)
                    Marker(chosen.name, coordinate: chosen.coordinate)
                        .tint(Theme.accent)
                    UserAnnotation()
                    Annotation(
                        "Reminder distance",
                        coordinate: Self.edge(of: chosen.coordinate, radiusM: radiusM),
                        anchor: .center
                    ) {
                        RadiusHandle()
                            .gesture(
                                DragGesture(coordinateSpace: .global)
                                    .onChanged { drag in
                                        resize(chosen, to: drag.location, proxy: proxy)
                                    }
                                    .onEnded { _ in fit(chosen) }
                            )
                    }
                    .annotationTitles(.hidden)
                }
            }
            .frame(height: 280)
        }
        .transition(.move(edge: .bottom).combined(with: .opacity))
    }

    /// Sets the radius to how far the handle is from the centre, in 10 m steps.
    private func resize(_ chosen: ChosenPlace, to point: CGPoint, proxy: MapProxy) {
        guard let coordinate = proxy.convert(point, from: .global) else { return }
        let metres = CLLocation(
            latitude: chosen.coordinate.latitude, longitude: chosen.coordinate.longitude
        ).distance(from: CLLocation(latitude: coordinate.latitude, longitude: coordinate.longitude))
        let limits = MemStore.PlaceLimits.radiusM
        radiusM = min(max(Int((metres / 10).rounded()) * 10, limits.lowerBound), limits.upperBound)
    }

    /// Zooms so the whole circle, and some map around it, is in view.
    private func fit(_ chosen: ChosenPlace) {
        let span = CLLocationDistance(radiusM) * 3
        withAnimation {
            camera = .region(
                MKCoordinateRegion(
                    center: chosen.coordinate, latitudinalMeters: span, longitudinalMeters: span))
        }
    }

    /// The point on the circle due east of its centre, where the handle sits.
    private static func edge(of center: CLLocationCoordinate2D, radiusM: Int)
        -> CLLocationCoordinate2D
    {
        let origin = MKMapPoint(center)
        let offset = CLLocationDistance(radiusM) * MKMapPointsPerMeterAtLatitude(center.latitude)
        return MKMapPoint(x: origin.x + offset, y: origin.y).coordinate
    }

    private static func distance(_ radiusM: Int) -> String {
        Measurement(value: Double(radiusM), unit: UnitLength.meters)
            .formatted(.measurement(width: .abbreviated, usage: .road))
    }

    private var hereSubtitle: String? {
        switch here.state {
        case .locating: "Finding you…"
        case .found(_, _, let address): address
        case .unavailable: "Location isn't available"
        }
    }

    private func row(_ choice: Selection, icon: String, title: String, subtitle: String?)
        -> some View
    {
        Button {
            select(choice)
        } label: {
            HStack(spacing: 14) {
                Image(systemName: icon)
                    .font(.title3)
                    .foregroundStyle(.secondary)
                    .frame(width: 28)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).lineLimit(2)
                    if let subtitle {
                        Text(subtitle)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .lineLimit(2)
                    }
                }
                Spacer(minLength: 0)
                if selection == choice {
                    if chosen?.selection == choice {
                        Image(systemName: "checkmark")
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.accent)
                    } else {
                        ProgressView()
                    }
                }
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(choice == .here && !here.isFound)
    }

    /// Finds where the choice is, so the map can show it and Save has a position to store.
    private func select(_ choice: Selection) {
        searching = false
        selection = choice
        Task {
            let place = await locate(choice)
            // A slower lookup for an earlier tap mustn't replace the latest choice.
            guard selection == choice else { return }
            if place == nil, case .result(let result) = choice {
                model.notice = "Couldn't find where \(result.title) is. Try another result."
            }
            radiusM = savedRadius(choice) ?? Self.defaultRadiusM
            withAnimation { chosen = place }
            if let place {
                fit(place)
            }
        }
    }

    private func locate(_ choice: Selection) async -> ChosenPlace? {
        switch choice {
        case .here:
            guard case .found(let coordinate, let name, let address) = here.state else {
                return nil
            }
            return ChosenPlace(
                selection: choice, name: name ?? "Current Location", address: address,
                coordinate: coordinate)
        case .saved(let id):
            guard let place = model.places.first(where: { $0.id == id }) else { return nil }
            return ChosenPlace(
                selection: choice, name: place.name, address: place.address,
                coordinate: CLLocationCoordinate2D(
                    latitude: place.latitude, longitude: place.longitude))
        case .result(let result):
            guard let coordinate = await PlaceSearch.coordinate(of: result) else { return nil }
            return ChosenPlace(
                selection: choice, name: result.title,
                address: result.subtitle.isEmpty ? nil : result.subtitle, coordinate: coordinate)
        }
    }

    private func savedRadius(_ choice: Selection) -> Int? {
        guard case .saved(let id) = choice else { return nil }
        return model.places.first { $0.id == id }?.radiusM
    }

    private func save() {
        guard let chosen else { return }
        let placeId: String?
        if case .saved(let id) = chosen.selection {
            placeId = id
            if savedRadius(chosen.selection) != radiusM {
                model.setPlaceRadius(id, radiusM: radiusM)
            }
        } else {
            placeId = model.addPlace(
                name: chosen.name, address: chosen.address,
                latitude: chosen.coordinate.latitude, longitude: chosen.coordinate.longitude,
                radiusM: radiusM)
        }
        if let placeId {
            onSave(.location(placeId: placeId, onArrival: onArrival))
        }
    }
}

/// The grip on the circle's edge that sets its radius.
private struct RadiusHandle: View {
    var body: some View {
        Circle()
            .fill(.white)
            .stroke(Theme.accent, lineWidth: 3)
            .frame(width: 26, height: 26)
            .shadow(radius: 2)
            // A larger target than it looks, so a thumb can catch it.
            .padding(12)
            .contentShape(.circle)
            .accessibilityLabel("Reminder distance")
    }
}

/// The location screen on its own, for a Location shortcut that skips the reminders sheet.
struct LocationSheet: View {
    @Environment(\.dismiss) private var dismiss
    let onSave: (AlarmItem.Trigger) -> Void

    var body: some View {
        NavigationStack {
            LocationReminderView { trigger in
                onSave(trigger)
                dismiss()
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                        .barButtonLabel()
                }
            }
        }
        .tint(Theme.accent)
        .macSheetSize(height: 620)
    }
}

/// Address and point-of-interest suggestions for what's typed, nearest first once located.
@MainActor
@Observable
private final class PlaceSearch: NSObject, MKLocalSearchCompleterDelegate {
    private(set) var results: [MKLocalSearchCompletion] = []
    var query = "" {
        didSet {
            completer.queryFragment = query
            if query.isEmpty {
                results = []
            }
        }
    }
    @ObservationIgnored private let completer = MKLocalSearchCompleter()

    override init() {
        super.init()
        completer.delegate = self
        completer.resultTypes = [.address, .pointOfInterest]
    }

    func near(_ region: MKCoordinateRegion) {
        completer.region = region
    }

    nonisolated func completerDidUpdateResults(_ completer: MKLocalSearchCompleter) {
        // The parameter is the same completer, but reading it here would send it across isolation.
        MainActor.assumeIsolated { results = self.completer.results }
    }

    nonisolated func completer(
        _ completer: MKLocalSearchCompleter, didFailWithError error: any Error
    ) {
        MainActor.assumeIsolated { results = [] }
    }

    /// A completion carries only text, so saving one looks up where it is.
    static func coordinate(of completion: MKLocalSearchCompletion) async -> CLLocationCoordinate2D?
    {
        let search = MKLocalSearch(request: MKLocalSearch.Request(completion: completion))
        return try? await search.start().mapItems.first?.location.coordinate
    }
}

/// Where the device is now, with its address.
@MainActor
@Observable
private final class CurrentPlace {
    enum State {
        case locating
        case found(CLLocationCoordinate2D, name: String?, address: String?)
        case unavailable
    }

    private(set) var state = State.locating

    var isFound: Bool {
        if case .found = state { true } else { false }
    }

    /// Asks for When In Use access if needed, then finds the device and its address. Returns a
    /// region around it for ranking search results.
    func locate() async -> MKCoordinateRegion? {
        // The Mac has no service sessions: live updates ask for access there on their own.
        #if os(iOS)
            let session = CLServiceSession(authorization: .whenInUse)
            defer { session.invalidate() }
        #endif
        do {
            for try await update in CLLocationUpdate.liveUpdates() {
                if update.authorizationDenied || update.authorizationDeniedGlobally {
                    break
                }
                guard let location = update.location else { continue }
                let found = try? await MKReverseGeocodingRequest(location: location)?
                    .mapItems.first?.address
                // The short form ("12 High St") names the place; the full one is its address.
                state = .found(
                    location.coordinate, name: found?.shortAddress,
                    address: found?.fullAddress.replacingOccurrences(of: "\n", with: ", "))
                return MKCoordinateRegion(
                    center: location.coordinate, latitudinalMeters: 20_000,
                    longitudinalMeters: 20_000)
            }
        } catch {}
        state = .unavailable
        return nil
    }
}
