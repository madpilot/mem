import Carbon.HIToolbox
import MemKit

/// Calls `action` when the shortcut is pressed, whichever app is in front.
///
/// Carbon's hot keys are the one system-wide shortcut API that needs no Accessibility
/// permission and works in the sandbox; an `NSEvent` global monitor needs both, and can only
/// watch the key, not stop it reaching the app in front.
@MainActor
final class GlobalHotKey {
    private let action: () -> Void
    private var handler: EventHandlerRef?
    private var registration: EventHotKeyRef?
    private var registered: HotKey?

    init(action: @escaping () -> Void) {
        self.action = action
        var pressed = EventTypeSpec(
            eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(
            GetApplicationEventTarget(),
            { _, _, context in
                guard let context else { return OSStatus(eventNotHandledErr) }
                let hotKey = Unmanaged<GlobalHotKey>.fromOpaque(context).takeUnretainedValue()
                // Carbon delivers application events on the main thread.
                MainActor.assumeIsolated { hotKey.action() }
                return noErr
            }, 1, &pressed, Unmanaged.passUnretained(self).toOpaque(), &handler)
    }

    /// Swaps in `hotKey`, or turns the shortcut off for `nil`. Returns `false` when another app
    /// already holds the shortcut.
    @discardableResult
    func register(_ hotKey: HotKey?) -> Bool {
        guard hotKey != registered else { return true }
        if let registration {
            UnregisterEventHotKey(registration)
            self.registration = nil
        }
        registered = hotKey
        guard let hotKey, hotKey.isUsable else { return true }
        // "mem!", so the event is recognisably ours.
        let id = EventHotKeyID(signature: 0x6D65_6D21, id: 1)
        let status = RegisterEventHotKey(
            hotKey.keyCode, Self.carbonModifiers(hotKey.modifiers), id, GetApplicationEventTarget(),
            0, &registration)
        return status == noErr
    }

    private static func carbonModifiers(_ modifiers: HotKey.Modifiers) -> UInt32 {
        var carbon = 0
        if modifiers.contains(.command) { carbon |= cmdKey }
        if modifiers.contains(.option) { carbon |= optionKey }
        if modifiers.contains(.control) { carbon |= controlKey }
        if modifiers.contains(.shift) { carbon |= shiftKey }
        return UInt32(carbon)
    }
}
