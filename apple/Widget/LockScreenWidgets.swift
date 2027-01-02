// The accessory families are the iPhone's lock screen; the Mac widget builds from this folder too.
#if os(iOS)
    import SwiftUI
    import WidgetKit

    /// Today on the lock screen: the count, and the first tasks where there's room. It shares the
    /// home screen widget's snapshot, so the two always agree.
    struct TodayLockScreenWidget: Widget {
        var body: some WidgetConfiguration {
            StaticConfiguration(kind: "TodayLockScreen", provider: TodayProvider()) { snapshot in
                TodayLockScreenView(snapshot: snapshot)
                    .containerBackground(.clear, for: .widget)
            }
            .configurationDisplayName("Today")
            .description("How many tasks are left for today.")
            .supportedFamilies([.accessoryRectangular, .accessoryCircular, .accessoryInline])
        }
    }

    struct TodayLockScreenView: View {
        @Environment(\.widgetFamily) private var family
        let snapshot: TodaySnapshot

        var body: some View {
            switch family {
            case .accessoryRectangular:
                rectangular
            case .accessoryInline:
                Label(Self.inlineCount(snapshot.tasks.count), systemImage: "checklist")
            default:
                circular
            }
        }

        private var rectangular: some View {
            VStack(alignment: .leading, spacing: 1) {
                Text(Self.taskCount(snapshot.tasks.count))
                    .font(.headline)
                    .widgetAccentable()
                if snapshot.tasks.isEmpty {
                    Text("Nothing for today")
                        .foregroundStyle(.secondary)
                }
                // Two rows fit under the count at the default text size.
                ForEach(snapshot.tasks.prefix(2)) { task in
                    Text(task.title)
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
                    Text("\(snapshot.tasks.count)")
                        .font(.title3.weight(.semibold))
                        .widgetAccentable()
                    Image(systemName: "checklist")
                        .font(.caption2)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Self.spokenCount(snapshot.tasks.count))
        }

        private static func taskCount(_ count: Int) -> String {
            count == 1 ? "1 task today" : "\(count) tasks today"
        }

        private static func inlineCount(_ count: Int) -> String {
            count == 0 ? "Nothing today" : "\(count) today"
        }

        private static func spokenCount(_ count: Int) -> String {
            switch count {
            case 0: "Nothing left for today"
            case 1: "1 task left for today"
            default: "\(count) tasks left for today"
            }
        }
    }

    /// A lock screen button that opens quick add, for adding a task without finding the app.
    struct QuickAddLockScreenWidget: Widget {
        var body: some WidgetConfiguration {
            StaticConfiguration(kind: "QuickAddLockScreen", provider: QuickAddProvider()) { _ in
                ZStack {
                    AccessoryWidgetBackground()
                    Image(systemName: "plus")
                        .font(.title2.weight(.semibold))
                        .widgetAccentable()
                }
                .accessibilityLabel("Add task")
                .containerBackground(.clear, for: .widget)
                .widgetURL(WidgetTheme.addURL)
            }
            .configurationDisplayName("Add Task")
            .description("Opens quick add.")
            .supportedFamilies([.accessoryCircular])
        }
    }

    /// The button never changes, so its one entry never expires.
    struct QuickAddProvider: TimelineProvider {
        struct Entry: TimelineEntry {
            var date = Date()
        }

        func placeholder(in context: Context) -> Entry { Entry() }

        func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
            completion(Entry())
        }

        func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
            completion(Timeline(entries: [Entry()], policy: .never))
        }
    }

    #Preview(as: .accessoryRectangular) {
        TodayLockScreenWidget()
    } timeline: {
        TodaySnapshot.sample
        TodaySnapshot(date: Date(), tasks: [])
    }

    #Preview(as: .accessoryCircular) {
        TodayLockScreenWidget()
    } timeline: {
        TodaySnapshot.sample
    }

    #Preview(as: .accessoryInline) {
        TodayLockScreenWidget()
    } timeline: {
        TodaySnapshot.sample
    }

    #Preview(as: .accessoryCircular) {
        QuickAddLockScreenWidget()
    } timeline: {
        QuickAddProvider.Entry()
    }
#endif
