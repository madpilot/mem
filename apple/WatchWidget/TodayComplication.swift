import MemKit
import SwiftUI
import WidgetKit

@main
struct MemWatchWidgetBundle: WidgetBundle {
    var body: some Widget {
        TodayComplication()
    }
}

/// One of the first few tasks, with the day it's due.
struct ComplicationTask: Identifiable {
    var id: String
    var day: String
    var title: String
}

struct TodayCount: TimelineEntry {
    var date: Date
    /// The first few open tasks, in Today's order.
    var tasks: [ComplicationTask]
    var count: Int

    static let sample = TodayCount(
        date: Date(),
        tasks: [
            ComplicationTask(id: "1", day: "Today", title: "Send the quarterly report"),
            ComplicationTask(id: "2", day: "Yesterday", title: "Book the plumber"),
            ComplicationTask(id: "3", day: "Today", title: "Call Sam back"),
        ],
        count: 5)
}

/// Reads Today from the Watch's store. The complication never calls the network: the Watch app
/// syncs and asks WidgetKit to reload.
struct TodayCountProvider: TimelineProvider {
    func placeholder(in context: Context) -> TodayCount { .sample }

    func getSnapshot(in context: Context, completion: @escaping (TodayCount) -> Void) {
        completion(context.isPreview ? .sample : Self.load(at: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TodayCount>) -> Void) {
        let now = Date()
        // Today's list changes at midnight even when nothing syncs: tomorrow's tasks join it.
        let midnight = Calendar.current.startOfDay(for: now.addingTimeInterval(24 * 60 * 60))
        completion(Timeline(entries: [Self.load(at: now)], policy: .after(midnight)))
    }

    static func load(at date: Date) -> TodayCount {
        let preferences = Preferences.shared
        NSTimeZone.default = preferences.timeZone
        // Its own HLC node, though it never writes, so it can't share a stamp with the app.
        let store = try? MemStore(
            url: try Preferences.storeURL(),
            clock: HybridClock(nodeId: "\(preferences.nodeId)w"))
        let focus = (try? store?.focus(profileId: preferences.activeFocusProfileId)) ?? Focus.none
        let entries = (try? store?.today(now: date, focus: focus)) ?? []
        let tasks = entries.prefix(3).map { entry in
            // A task is in Today for its do date or, failing that, its deadline.
            let due = entry.task.doDate ?? entry.task.deadline
            return ComplicationTask(
                id: entry.id,
                day: due.map {
                    DayText.relative(Today.localDate(of: $0, in: .current), now: date)
                } ?? "Today",
                title: entry.task.title)
        }
        return TodayCount(date: date, tasks: tasks, count: entries.count)
    }
}

struct TodayComplication: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "TodayComplication", provider: TodayCountProvider()) { entry in
            TodayComplicationView(entry: entry)
                .containerBackground(.background, for: .widget)
                // The Watch app opens Today for this URL; it can't share the app's constant.
                .widgetURL(URL(string: "mem://today"))
        }
        .configurationDisplayName("Today")
        .description("What's left for today.")
        .supportedFamilies([.accessoryRectangular, .accessoryCircular, .accessoryCorner])
    }
}

struct TodayComplicationView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TodayCount

    var body: some View {
        switch family {
        case .accessoryRectangular:
            rectangular
        case .accessoryCorner:
            Image(systemName: "checklist")
                .font(.title2)
                .widgetLabel("\(entry.count) today")
                .accessibilityLabel(Self.spokenCount(entry.count))
        default:
            circular
        }
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(Self.taskCount(entry.count))
                .font(.headline)
                .widgetAccentable()
            if entry.tasks.isEmpty {
                Text("Nothing left for today")
                    .foregroundStyle(.secondary)
            }
            ForEach(entry.tasks) { task in
                Text("\(Text(task.day).foregroundStyle(.secondary)) · \(task.title)")
                    .lineLimit(1)
            }
        }
        .font(.caption)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var circular: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 0) {
                Text("\(entry.count)")
                    .font(.title3.weight(.semibold))
                    .widgetAccentable()
                Image(systemName: "checklist")
                    .font(.caption2)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Self.spokenCount(entry.count))
    }

    private static func taskCount(_ count: Int) -> String {
        count == 1 ? "1 task" : "\(count) tasks"
    }

    private static func spokenCount(_ count: Int) -> String {
        switch count {
        case 0: "Nothing left for today"
        case 1: "1 task left for today"
        default: "\(count) tasks left for today"
        }
    }
}

#Preview(as: .accessoryRectangular) {
    TodayComplication()
} timeline: {
    TodayCount.sample
    TodayCount(date: Date(), tasks: [], count: 0)
}
