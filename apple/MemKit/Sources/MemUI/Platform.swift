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
            // AppKit's window background is white in light mode, the same as a card, so the
            // cards would vanish. UIKit's grouped colours, matched here, keep them apart.
            Color(light: 0xF2F2F7, dark: 0x000000)
        #else
            Color(.systemGroupedBackground)
        #endif
    }

    /// A card or row sitting on `groupedBackground`.
    static var cardBackground: Color {
        #if os(macOS)
            Color(light: 0xFFFFFF, dark: 0x1C1C1E)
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

#if os(macOS)
    extension Color {
        /// A colour that follows the window's light or dark appearance.
        fileprivate init(light: UInt32, dark: UInt32) {
            self.init(
                nsColor: NSColor(name: nil) { appearance in
                    let isDark = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
                    return NSColor(Color(hex: isDark ? dark : light))
                })
        }
    }
#endif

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

    /// Gives a sheet room on the Mac, where a sheet is only as big as its content says and a
    /// list or form says nothing, so it opens empty. The iPhone and iPad size sheets themselves.
    func macSheetSize(width: CGFloat = 460, height: CGFloat) -> some View {
        #if os(macOS)
            frame(minWidth: width, idealWidth: width, minHeight: height, idealHeight: height)
        #else
            self
        #endif
    }

    /// A sheet's Cancel, Save or Close button: the icon on the iPhone and iPad, whose glass bar
    /// buttons show one, and the title on the Mac, whose sheet buttons are words.
    func barButtonLabel() -> some View {
        #if os(macOS)
            labelStyle(.titleOnly)
        #else
            self
        #endif
    }

    /// Buttons and menus that fill a form's rows. A Mac form draws each as a push button inside
    /// the row; the iPhone and iPad already draw them as the row, with a highlight on tap.
    func formRowButtons() -> some View {
        #if os(macOS)
            buttonStyle(.plain).menuIndicator(.hidden)
        #else
            self
        #endif
    }

    /// A list of tasks. A Mac's plain list floats its section headers on a grey band; the inset
    /// style leaves them as text above their rows, as the iPad draws them.
    func taskListStyle() -> some View {
        #if os(macOS)
            listStyle(.inset)
        #else
            listStyle(.plain)
        #endif
    }

    /// A page's title and task count. The iPad shows them as a large title above the list. The
    /// Mac has no large titles, so a PageTitle row at the top of the list shows them there, and
    /// the small title comes out of the toolbar.
    func pageTitle(_ title: String, subtitle: String) -> some View {
        #if os(macOS)
            navigationTitle(title).toolbar(removing: .title)
        #else
            navigationTitle(title).navigationSubtitle(subtitle)
        #endif
    }

    /// Lets a list's row be dragged, with `provider` called as the drag starts. A Mac hands
    /// the drag to the list's table: with SwiftUI's onDrag, the window loses the next click
    /// after every drag, dropped or not.
    func listRowDrag(_ provider: @escaping () -> NSItemProvider) -> some View {
        #if os(macOS)
            itemProvider(provider)
        #else
            onDrag(provider)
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

#if os(iOS)
    extension ListSelection.Click {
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
    }
#endif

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

/// The first row of a Mac list: the page's title and task count, standing in for the iPad's
/// large title, which scrolls away with the list in the same way.
struct PageTitle: View {
    let title: String
    let subtitle: String

    var body: some View {
        #if os(macOS)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.largeTitle.bold())
                Text(subtitle)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .padding(.bottom, 6)
            .listRowSeparator(.hidden)
        #else
            EmptyView()
        #endif
    }
}
