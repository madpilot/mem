import SwiftUI

/// A row's background with a drop line on its top or bottom edge, at a depth. It's drawn in the
/// background because that spans the whole cell, so the lines sit where the separators are.
struct DropLines: View {
    let above: Int?
    let below: Int?
    let background: Color
    var indent = DropLine.indent

    var body: some View {
        ZStack {
            background
            VStack(spacing: 0) {
                DropLine(depth: above, indent: indent).opacity(above == nil ? 0 : 1)
                Spacer()
                DropLine(depth: below, indent: indent).opacity(below == nil ? 0 : 1)
            }
        }
    }
}

struct DropLine: View {
    /// How far each level of an outline is indented.
    static let indent: CGFloat = 28
    /// The same, in a sidebar's smaller rows.
    static let compactIndent: CGFloat = 18

    let depth: Int?
    var indent = DropLine.indent

    var body: some View {
        HStack(spacing: 0) {
            Circle()
                .strokeBorder(Theme.accent, lineWidth: 2)
                .frame(width: 8, height: 8)
            Rectangle()
                .fill(Theme.accent)
                .frame(height: 2)
        }
        // Lines up with the row's content at that depth, past the list's own 20 point inset.
        .padding(.leading, 20 + CGFloat(depth ?? 0) * indent)
        .padding(.trailing, 20)
    }
}
