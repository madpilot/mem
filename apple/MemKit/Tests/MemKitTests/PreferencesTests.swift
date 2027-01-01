import Foundation
import Testing

@testable import MemKit

@Suite("Preferences")
struct PreferencesTests {
    let melbourne = TimeZone(identifier: "Australia/Melbourne")!
    let london = TimeZone(identifier: "Europe/London")!
    let tokyo = TimeZone(identifier: "Asia/Tokyo")!

    func preferences() -> Preferences {
        let suite = "mem-tests-\(UUID().uuidString)"
        return Preferences(defaults: UserDefaults(suiteName: suite)!)
    }

    @Suite("Time zone")
    struct TimeZones {
        let base = PreferencesTests()

        @Test("takes the phone's zone the first time, and keeps it after")
        func adopt() {
            let preferences = base.preferences()

            preferences.adoptTimeZoneIfUnset(base.melbourne)
            preferences.adoptTimeZoneIfUnset(base.london)

            #expect(preferences.timeZone == base.melbourne)
        }

        @Test("suggests the phone's zone when it has moved")
        func moved() {
            let preferences = base.preferences()
            preferences.setTimeZone(base.melbourne)

            #expect(preferences.suggestedTimeZone(device: base.london) == base.london)
            #expect(preferences.suggestedTimeZone(device: base.melbourne) == nil)
        }

        @Test("stops suggesting a zone once turned down, until the phone moves again")
        func declined() {
            let preferences = base.preferences()
            preferences.setTimeZone(base.melbourne)

            preferences.declineTimeZone(base.london)

            #expect(preferences.suggestedTimeZone(device: base.london) == nil)
            #expect(preferences.suggestedTimeZone(device: base.tokyo) == base.tokyo)
        }

        @Test("asks again about a declined zone after choosing another")
        func chosenAgain() {
            let preferences = base.preferences()
            preferences.setTimeZone(base.melbourne)
            preferences.declineTimeZone(base.london)

            preferences.setTimeZone(base.tokyo)

            #expect(preferences.suggestedTimeZone(device: base.london) == base.london)
        }
    }
}
