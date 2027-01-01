import MemKit
import SwiftUI

#if os(macOS)
    import AppKit
#else
    import UIKit
#endif

/// The system colours the views use, under one name on every platform. UIKit's grouped colours
/// have no AppKit counterpart, so the Mac maps each to the colour that plays the same part.
extension Color {
    /// Behind grouped content, such as a sheet of cards.
    static var groupedBackground: Color {
        #if os(macOS)
            Color(nsColor: .windowBackgroundColor)
        #else
            Color(.systemGroupedBackground)
        #endif
    }

    /// A card or row sitting on `groupedBackground`.
    static var cardBackground: Color {
        #if os(macOS)
            Color(nsColor: .controlBackgroundColor)
        #else
            Color(.secondarySystemGroupedBackground)
        #endif
    }

    /// A plain list row.
    static var rowBackground: Color {
        #if os(macOS)
            Color(nsColor: .controlBackgroundColor)
        #else
            Color(.systemBackground)
        #endif
    }

    /// A row picked for a bulk change.
    static var selectedRowBackground: Color {
        #if os(macOS)
            Color(nsColor: .unemphasizedSelectedContentBackgroundColor)
        #else
            Color(.systemGray5)
        #endif
    }

    /// A highlighted choice in a list of suggestions.
    static var highlightFill: Color {
        #if os(macOS)
            Color(nsColor: .quaternaryLabelColor)
        #else
            Color(.tertiarySystemFill)
        #endif
    }

    static var separatorLine: Color {
        #if os(macOS)
            Color(nsColor: .separatorColor)
        #else
            Color(.separator)
        #endif
    }
}

extension SearchFieldPlacement {
    /// Always showing: under the title on the iPhone, and in the toolbar on the Mac.
    static var alwaysVisible: SearchFieldPlacement {
        #if os(iOS)
            .navigationBarDrawer(displayMode: .always)
        #else
            .toolbar
        #endif
    }
}

extension View {
    /// A small title in the bar, as a sheet or pushed page has on the iPhone. The Mac has no
    /// large titles, so there's nothing to change there.
    func inlineNavigationTitle() -> some View {
        #if os(iOS)
            navigationBarTitleDisplayMode(.inline)
        #else
            self
        #endif
    }

    /// Hides the tab bar where there is one, such as while picking tasks for a bulk change.
    func tabBarHidden(_ isHidden: Bool) -> some View {
        #if os(iOS)
            toolbar(isHidden ? .hidden : .automatic, for: .tabBar)
        #else
            self
        #endif
    }

    /// A field for a web address: no capitals, and the URL keyboard where there is one.
    func urlEntry() -> some View {
        #if os(iOS)
            keyboardType(.URL).textInputAutocapitalization(.never)
        #else
            self
        #endif
    }
}

extension ListSelection.Click {
    #if os(macOS)
        /// The click that the keys held make of a plain one.
        init(_ flags: NSEvent.ModifierFlags) {
            if flags.contains(.command) {
                self = .toggle
            } else if flags.contains(.shift) {
                self = .extend
            } else {
                self = .plain
            }
        }
    #else
        /// The tap that the keys held on a hardware keyboard make of a plain one.
        init(_ flags: UIKeyModifierFlags) {
            if flags.contains(.command) {
                self = .toggle
            } else if flags.contains(.shift) {
                self = .extend
            } else {
                self = .plain
            }
        }
    #endif
}

#if os(iOS)
    /// A tap that reports the keys held, which SwiftUI's own tap can't on iOS.
    struct KeyedTap: UIGestureRecognizerRepresentable {
        let action: (ListSelection.Click) -> Void

        func makeUIGestureRecognizer(context: Context) -> UITapGestureRecognizer {
            UITapGestureRecognizer()
        }

        func handleUIGestureRecognizerAction(
            _ recognizer: UITapGestureRecognizer, context: Context
        ) {
            if recognizer.state == .ended {
                action(ListSelection.Click(recognizer.modifierFlags))
            }
        }
    }
#endif
