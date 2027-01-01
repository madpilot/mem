#if os(macOS)
    import AppKit
    import MemKit
    import SwiftUI

    /// Turns the global quick add shortcut on or off, and records a new one.
    struct QuickAddShortcutSection: View {
        @State private var hotKey = Preferences.shared.quickAddHotKey
        @State private var recording = false
        @State private var monitor: Any?

        var body: some View {
            Section {
                Toggle("Quick Add from Any App", isOn: isOn)
                if let hotKey {
                    LabeledContent("Shortcut") {
                        Button(recording ? "Type a Shortcut…" : hotKey.symbols) {
                            if recording {
                                stopRecording()
                            } else {
                                startRecording()
                            }
                        }
                    }
                }
            } header: {
                Text("Quick Add")
            } footer: {
                Text(
                    "Opens quick add over whatever app is in front. A shortcut needs Command, Option or Control."
                )
            }
            .onDisappear(perform: stopRecording)
        }

        private var isOn: Binding<Bool> {
            Binding {
                hotKey != nil
            } set: { on in
                save(on ? .standard : nil)
            }
        }

        private func save(_ latest: HotKey?) {
            hotKey = latest
            Preferences.shared.quickAddHotKey = latest
        }

        private func startRecording() {
            recording = true
            monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
                if event.keyCode == Self.escape {
                    stopRecording()
                    return nil
                }
                let recorded = HotKey(
                    keyCode: UInt32(event.keyCode), modifiers: Self.modifiers(event.modifierFlags),
                    key: Self.name(of: event))
                guard recorded.isUsable else {
                    NSSound.beep()
                    return nil
                }
                save(recorded)
                stopRecording()
                return nil
            }
        }

        private func stopRecording() {
            recording = false
            if let monitor {
                NSEvent.removeMonitor(monitor)
            }
            monitor = nil
        }

        private static let escape: UInt16 = 53

        /// Keys that type nothing printable, named as macOS menus show them.
        private static let named: [UInt16: String] = [
            49: "Space", 36: "↩", 48: "⇥", 51: "⌫", 117: "⌦",
            123: "←", 124: "→", 125: "↓", 126: "↑",
        ]

        private static func name(of event: NSEvent) -> String {
            named[event.keyCode] ?? event.charactersIgnoringModifiers?.uppercased() ?? "?"
        }

        private static func modifiers(_ flags: NSEvent.ModifierFlags) -> HotKey.Modifiers {
            var modifiers: HotKey.Modifiers = []
            if flags.contains(.command) { modifiers.insert(.command) }
            if flags.contains(.option) { modifiers.insert(.option) }
            if flags.contains(.control) { modifiers.insert(.control) }
            if flags.contains(.shift) { modifiers.insert(.shift) }
            return modifiers
        }
    }
#endif
