import CoreLocation
import MapKit
import MemKit
import SwiftUI

/// Picks a place for a reminder that goes off on arriving or leaving: where you are now, a saved
/// place, or an address search.
struct LocationReminderView: View {
    @Environment(AppModel.self) private var model
    @State private var search = PlaceSearch()
    @State private var here = CurrentPlace()
    @State private var selection: Selection?
    @State private var onArrival = true
    @State private var saving = false
    let onSave: (AlarmItem.Trigger) -> Void

    enum Selection: Equatable {
        case here
        case saved(String)
        case result(MKLocalSearchCompletion)
    }

    var body: some View {
        List {
            Section {
                Picker("Remind me", selection: $onArrival) {
                    Text("When I Arrive").tag(true)
                    Text("When I Leave").tag(false)
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }
            Section {
                if search.query.isEmpty {
                    row(.here, icon: "location", title: "Current Location", subtitle: hereSubtitle)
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
        .searchable(
            text: $search.query, placement: .navigationBarDrawer(displayMode: .always),
            prompt: "Search or Enter Address"
        )
        .navigationTitle("Location Reminders")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") { Task { await save() } }
                    .disabled(selection == nil || saving)
            }
        }
        .task {
            if let region = await here.locate() {
                search.near(region)
            }
        }
    }

    private var hereSubtitle: String? {
        switch here.state {
        case .locating: "Finding you…"
        case .found(_, let address): address
        case .unavailable: "Location isn't available"
        }
    }

    private func row(_ choice: Selection, icon: String, title: String, subtitle: String?)
        -> some View
    {
        Button {
            selection = choice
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
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
                if selection == choice {
                    Image(systemName: "checkmark")
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.accent)
                }
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(choice == .here && !here.isFound)
    }

    private func save() async {
        guard let selection else { return }
        saving = true
        defer { saving = false }
        let placeId: String?
        switch selection {
        case .saved(let id):
            placeId = id
        case .here:
            guard case .found(let coordinate, let address) = here.state else { return }
            placeId = model.addPlace(
                name: address ?? "Current Location", address: address,
                latitude: coordinate.latitude, longitude: coordinate.longitude)
        case .result(let result):
            guard let coordinate = await PlaceSearch.coordinate(of: result) else {
                model.notice = "Couldn't find where \(result.title) is. Try another result."
                return
            }
            placeId = model.addPlace(
                name: result.title, address: result.subtitle.isEmpty ? nil : result.subtitle,
                latitude: coordinate.latitude, longitude: coordinate.longitude)
        }
        if let placeId {
            onSave(.location(placeId: placeId, onArrival: onArrival))
        }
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
                }
            }
        }
        .tint(Theme.accent)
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
        case found(CLLocationCoordinate2D, address: String?)
        case unavailable
    }

    private(set) var state = State.locating

    var isFound: Bool {
        if case .found = state { true } else { false }
    }

    /// Asks for When In Use access if needed, then finds the device and its address. Returns a
    /// region around it for ranking search results.
    func locate() async -> MKCoordinateRegion? {
        let session = CLServiceSession(authorization: .whenInUse)
        defer { session.invalidate() }
        do {
            for try await update in CLLocationUpdate.liveUpdates() {
                if update.authorizationDenied || update.authorizationDeniedGlobally {
                    break
                }
                guard let location = update.location else { continue }
                let address = try? await MKReverseGeocodingRequest(location: location)?
                    .mapItems.first?.address?.fullAddress.replacingOccurrences(of: "\n", with: ", ")
                state = .found(location.coordinate, address: address)
                return MKCoordinateRegion(
                    center: location.coordinate, latitudinalMeters: 20_000,
                    longitudinalMeters: 20_000)
            }
        } catch {}
        state = .unavailable
        return nil
    }
}
