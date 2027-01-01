import SwiftUI

/// The app icon's m, three ticks joined by two arches, drawn without its square so it can sit on
/// any background. Drawn rather than bundled as an image so it stays sharp at every size and can
/// take the icon's dark colours.
///
/// The paths are `design/mem-icons/source/icon.svg`, in its 1024-point space. The handover says
/// not to redraw the mark, so change that file first and copy the paths here.
struct MemMark: View {
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Canvas { context, size in
            let scale = min(size.width, size.height) / Self.extent.width
            let offset = CGPoint(
                x: (size.width - Self.extent.width * scale) / 2 - Self.extent.minX * scale,
                y: (size.height - Self.extent.height * scale) / 2 - Self.extent.minY * scale)
            context.translateBy(x: offset.x, y: offset.y)
            context.scaleBy(x: scale, y: scale)
            let stroke = StrokeStyle(lineWidth: 88, lineCap: .round, lineJoin: .round)
            // The ticks go in front of the arches, as the handover requires.
            for x in [344.0, 586.0] {
                context.stroke(Self.arch(from: x), with: .color(archColor), style: stroke)
            }
            for x in [194.0, 436.0, 678.0] {
                context.stroke(Self.tick(from: x), with: .color(tickColor), style: stroke)
            }
        }
        .aspectRatio(Self.extent.width / Self.extent.height, contentMode: .fit)
        .accessibilityHidden(true)
    }

    private var tickColor: Color {
        colorScheme == .dark ? Color(hex: 0x7CCBC3) : .white
    }

    private var archColor: Color {
        colorScheme == .dark ? Color(hex: 0x3B7F79) : Color(hex: 0xA9D3CE)
    }

    /// The strokes' bounds, round caps included, so the mark fills its frame without the icon's
    /// margin.
    private static let extent = CGRect(x: 150, y: 250, width: 722, height: 502)

    private static func tick(from x: Double) -> Path {
        Path { path in
            path.move(to: CGPoint(x: x, y: 478))
            path.addLine(to: CGPoint(x: x, y: 708))
            path.addLine(to: CGPoint(x: x + 150, y: 360))
        }
    }

    private static func arch(from x: Double) -> Path {
        Path { path in
            path.move(to: CGPoint(x: x, y: 360))
            path.addCurve(
                to: CGPoint(x: x + 92, y: 410),
                control1: CGPoint(x: x + 34, y: 282),
                control2: CGPoint(x: x + 92, y: 306))
            path.addLine(to: CGPoint(x: x + 92, y: 518))
        }
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255)
    }
}
