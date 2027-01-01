#if os(iOS)
    import SwiftUI
    import UIKit

    /// Shows the "Task added" toast in a window of its own. The toast appears while quick add is
    /// open, and a view in the app's window would sit under that sheet and its dimming.
    @MainActor
    enum ToastWindow {
        private static var window: PassthroughWindow?

        static func install(model: AppModel) {
            guard window == nil,
                let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }
                )
                .first
            else { return }
            let window = PassthroughWindow(windowScene: scene)
            let host = UIHostingController(
                rootView: AddedToast { window.touchable = $0 }.environment(model))
            host.view.backgroundColor = .clear
            window.rootViewController = host
            window.windowLevel = .alert
            // Shown without becoming key, so the keyboard stays with quick add.
            window.isHidden = false
            Self.window = window
        }
    }

    /// Passes every touch outside the toast through to the app below.
    private final class PassthroughWindow: UIWindow {
        /// Where the toast is, in window coordinates. SwiftUI draws into one hosting view, so hit
        /// testing by view can't tell the toast from the empty space around it.
        var touchable: CGRect = .null

        override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
            touchable.contains(point) ? super.hitTest(point, with: event) : nil
        }
    }

    private struct AddedToast: View {
        @Environment(AppModel.self) private var model
        let onFrame: (CGRect) -> Void

        var body: some View {
            VStack {
                if let added = model.added {
                    Button {
                        model.openAdded(added)
                    } label: {
                        HStack(spacing: 6) {
                            Text(Self.message(added))
                            Image(systemName: "chevron.right")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(.secondary)
                        }
                        .font(.subheadline.weight(.medium))
                        .padding(.horizontal, 18)
                        .padding(.vertical, 12)
                        .glassEffect(.regular.interactive(), in: .capsule)
                    }
                    .buttonStyle(.plain)
                    .onGeometryChange(for: CGRect.self) {
                        $0.frame(in: .global)
                    } action: {
                        onFrame($0)
                    }
                    .onDisappear { onFrame(.null) }
                    .task(id: added.id) {
                        try? await Task.sleep(for: .seconds(3))
                        if model.added == added {
                            model.added = nil
                        }
                    }
                    .transition(.move(edge: .top).combined(with: .opacity))
                }
                Spacer()
            }
            .padding(.top, 4)
            .animation(.spring(duration: 0.35), value: model.added)
        }

        static func message(_ added: AppModel.AddedTask) -> String {
            guard let name = added.categoryName else { return "Task added" }
            return "Task added to \(name)"
        }
    }
#endif
