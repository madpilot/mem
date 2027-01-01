#if os(iOS)
    import MemKit
    import WatchConnectivity

    /// The phone's end of WatchConnectivity: it signs the Watch in and tells it the active focus
    /// profile.
    @MainActor
    final class WatchLink: NSObject, WCSessionDelegate {
        /// Whether a paired Watch has mem installed, so Settings can offer to sign it in.
        private(set) var isWatchReady = false
        private let changed: () -> Void
        private var focusProfileId: String??

        init(changed: @escaping () -> Void) {
            self.changed = changed
            super.init()
            guard WCSession.isSupported() else { return }
            WCSession.default.delegate = self
            WCSession.default.activate()
        }

        func send(_ signIn: WatchMessages.SignIn) throws {
            WCSession.default.transferUserInfo(try WatchMessages.userInfo(signIn))
        }

        /// Tells the Watch the active focus profile. Kept until the session is active.
        func updateFocus(_ profileId: String?) {
            focusProfileId = .some(profileId)
            sendFocus()
        }

        private func sendFocus() {
            guard let focusProfileId, WCSession.default.activationState == .activated,
                WCSession.default.isWatchAppInstalled
            else { return }
            try? WCSession.default.updateApplicationContext(
                WatchMessages.context(focusProfileId: focusProfileId))
        }

        private func refresh() {
            let session = WCSession.default
            isWatchReady =
                session.activationState == .activated && session.isPaired
                && session.isWatchAppInstalled
            sendFocus()
            changed()
        }

        nonisolated func session(
            _ session: WCSession, activationDidCompleteWith state: WCSessionActivationState,
            error: (any Error)?
        ) {
            Task { @MainActor in refresh() }
        }

        nonisolated func sessionWatchStateDidChange(_ session: WCSession) {
            Task { @MainActor in refresh() }
        }

        nonisolated func sessionDidBecomeInactive(_ session: WCSession) {}

        // Switching to another Watch deactivates the session; activating again picks up the new
        // one.
        nonisolated func sessionDidDeactivate(_ session: WCSession) {
            session.activate()
        }
    }
#endif
