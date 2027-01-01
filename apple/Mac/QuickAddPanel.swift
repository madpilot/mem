import AppKit
import MemUI
import SwiftUI

/// Quick add floating over whatever app is in front, like Spotlight.
///
/// A non-activating panel takes the typing without bringing mem's main window forward, so the
/// app you were in is still in front once the task is added.
final class QuickAddPanel: NSPanel {
    private let model: AppModel

    init(model: AppModel) {
        self.model = model
        super.init(
            contentRect: NSRect(x: 0, y: 0, width: 560, height: 160),
            styleMask: [.nonactivatingPanel, .titled, .fullSizeContentView],
            backing: .buffered, defer: true)
        titleVisibility = .hidden
        titlebarAppearsTransparent = true
        isMovableByWindowBackground = true
        isFloatingPanel = true
        level = .floating
        // Over a full-screen app, and on whichever Space is showing.
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
        for button in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
            standardWindowButton(button)?.isHidden = true
        }
    }

    // A titled panel that doesn't activate its app is only key if it says it can be.
    override var canBecomeKey: Bool { true }

    /// Clicking anywhere else puts it away, as Spotlight does. A reminder or location sheet
    /// takes key from the panel while it's open, so it doesn't count.
    override func resignKey() {
        super.resignKey()
        if attachedSheet == nil {
            close()
        }
    }

    func toggle() {
        if isVisible {
            close()
        } else {
            show()
        }
    }

    private func show() {
        // A fresh view each time, so a draft put away with Escape doesn't come back.
        let content = QuickAddPanelView { [weak self] in self?.close() }.environment(model)
        let controller = NSHostingController(rootView: content)
        controller.sizingOptions = .preferredContentSize
        contentViewController = controller
        placeOnActiveScreen()
        makeKeyAndOrderFront(nil)
    }

    /// Centred, a third of the way down the screen with the mouse on it, where Spotlight sits.
    private func placeOnActiveScreen() {
        let mouse = NSEvent.mouseLocation
        let screen = NSScreen.screens.first { $0.frame.contains(mouse) } ?? NSScreen.main
        guard let visible = screen?.visibleFrame else { return }
        let size = frame.size
        setFrameTopLeftPoint(
            NSPoint(x: visible.midX - size.width / 2, y: visible.maxY - visible.height / 3))
    }
}
