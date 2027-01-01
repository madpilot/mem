import Foundation
import Testing

@testable import MemKit

@Suite("Quick add shortcut")
struct HotKeyTests {
    let commandShiftA = HotKey(keyCode: 0, modifiers: [.command, .shift], key: "A")

    @Test("spells its modifiers in the Mac's menu order")
    func symbols() {
        let all = HotKey(
            keyCode: 49, modifiers: [.command, .shift, .option, .control], key: "Space")

        #expect(all.symbols == "⌃⌥⇧⌘Space")
    }

    @Suite("Usable as a global shortcut")
    struct Usable {
        @Test("needs Command, Option or Control")
        func needsModifier() {
            #expect(HotKey(keyCode: 0, modifiers: [.option], key: "A").isUsable)
            #expect(!HotKey(keyCode: 0, modifiers: [.shift], key: "A").isUsable)
            #expect(!HotKey(keyCode: 0, modifiers: [], key: "A").isUsable)
        }
    }

    @Suite("Saved in preferences")
    struct Saved {
        let base = PreferencesTests()
        let outer = HotKeyTests()

        @Test("starts as Control-Option-Space")
        func standard() {
            #expect(base.preferences().quickAddHotKey == .standard)
            #expect(HotKey.standard.symbols == "⌃⌥Space")
        }

        @Test("keeps a recorded shortcut")
        func recorded() {
            let preferences = base.preferences()

            preferences.quickAddHotKey = outer.commandShiftA

            #expect(preferences.quickAddHotKey == outer.commandShiftA)
        }

        @Test("stays off once turned off")
        func off() {
            let preferences = base.preferences()

            preferences.quickAddHotKey = nil

            #expect(preferences.quickAddHotKey == nil)
        }
    }
}
