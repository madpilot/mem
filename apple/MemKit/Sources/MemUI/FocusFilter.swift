import AppIntents
import MemKit

/// A focus profile, as Siri, Shortcuts and iOS Settings show it.
public struct FocusProfileEntity: AppEntity {
    public static let typeDisplayRepresentation: TypeDisplayRepresentation = "Focus Profile"
    public static let defaultQuery = FocusProfileQuery()

    public let id: String
    public let name: String

    public var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)")
    }

    init(_ profile: FocusProfileItem) {
        id = profile.id
        name = profile.name
    }
}

public struct FocusProfileQuery: EntityQuery {
    @Dependency private var model: AppModel

    public init() {}

    public func entities(for identifiers: [String]) async throws -> [FocusProfileEntity] {
        await model.focusProfiles.filter { identifiers.contains($0.id) }.map(
            FocusProfileEntity.init)
    }

    public func suggestedEntities() async throws -> [FocusProfileEntity] {
        await model.focusProfiles.map(FocusProfileEntity.init)
    }
}

/// The Focus filter. Set up once per Focus in iOS Settings, it applies a focus profile while the
/// Focus is on.
public struct FocusProfileFilter: SetFocusFilterIntent {
    public static let title: LocalizedStringResource = "Apply a Focus Profile"
    public static let description: IntentDescription? =
        "Hides the profile's categories from lists, widgets and reminders while this Focus is on."

    @Parameter(title: "Focus Profile")
    public var profile: FocusProfileEntity?

    @Dependency private var model: AppModel

    public init() {}

    public var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(profile?.name ?? "Show Everything")")
    }

    /// iOS calls this when the Focus turns on, and again with no profile when it turns off.
    public func perform() async throws -> some IntentResult {
        let id = profile?.id
        // iOS usually runs this with the app in the background, where the store is suspended.
        await model.whileAwake { model.applyFocus(profileId: id) }
        return .result()
    }

    // The suggestion context doesn't say which Focus is being set up, so every profile is offered
    // rather than the one whose name matches.
    public static func suggestedFocusFilters(for context: FocusFilterSuggestionContext) async
        -> [FocusProfileFilter]
    {
        let profiles = (try? await FocusProfileQuery().suggestedEntities()) ?? []
        return profiles.map { profile in
            let filter = FocusProfileFilter()
            filter.profile = profile
            return filter
        }
    }
}
