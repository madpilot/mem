import AppIntents
import MemKit
import SwiftUI
import WidgetKit

/// One Today task, as the widget shows it.
struct WidgetTask: Identifiable {
    var id: String
    var title: String
    var priority: Int
    var overdue: Bool
}

struct TodaySnapshot: TimelineEntry {
    var date: Date
    var tasks: [WidgetTask]

    static let sample = TodaySnapshot(
        date: Date(),
        tasks: [
            WidgetTask(id: "1", title: "Send the quarterly report", priority: 1, overdue: false),
            WidgetTask(id: "2", title: "Book the plumber", priority: 2, overdue: true),
            WidgetTask(id: "3", title: "Review pull requests", priority: 3, overdue: false),
            WidgetTask(id: "4", title: "Water the tomatoes", priority: 3, overdue: false),
            WidgetTask(id: "5", title: "Call Sam back", priority: 4, overdue: false),
        ])
}

/// Reads Today from the App Group store. The widget never calls the network: the app syncs and
/// asks WidgetKit to reload.
struct TodayProvider: TimelineProvider {
    func placeholder(in context: Context) -> TodaySnapshot { .sample }

    func getSnapshot(in context: Context, completion: @escaping (TodaySnapshot) -> Void) {
        completion(context.isPreview ? .sample : Self.load(at: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TodaySnapshot>) -> Void) {
        let now = Date()
        // Today's list changes at midnight even when nothing syncs: tomorrow's tasks join it.
        let midnight = Calendar.current.startOfDay(for: now.addingTimeInterval(24 * 60 * 60))
        completion(Timeline(entries: [Self.load(at: now)], policy: .after(midnight)))
    }

    static func load(at date: Date) -> TodaySnapshot {
        let entries = (try? WidgetStore.open().today(now: date)) ?? []
        return TodaySnapshot(
            date: date,
            tasks: entries.map {
                WidgetTask(
                    id: $0.task.id, title: $0.task.title, priority: $0.task.priority,
                    overdue: $0.overdue)
            })
    }
}

enum WidgetStore {
    static func open() throws -> MemStore {
        // Its own HLC node, so a write here can never tie with one the app makes in the same
        // millisecond.
        let clock = HybridClock(nodeId: "\(Preferences.shared.nodeId)w")
        return try MemStore(url: try Preferences.storeURL(), clock: clock)
    }
}

/// Completes a task from the widget's checkbox. The write waits in the store's outbox until the
/// app next syncs, because only the app holds the tokens to refresh.
struct CompleteTaskIntent: AppIntent {
    static let title: LocalizedStringResource = "Complete Task"
    static let isDiscoverable = false

    @Parameter(title: "Task ID")
    var taskId: String

    init() {}

    init(taskId: String) {
        self.taskId = taskId
    }

    func perform() async throws -> some IntentResult {
        try WidgetStore.open().complete(taskId: taskId)
        return .result()
    }
}

struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "Today", provider: TodayProvider()) { snapshot in
            TodayWidgetView(snapshot: snapshot)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Today")
        .description("Today's tasks, in priority order.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct TodayWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let snapshot: TodaySnapshot

    var body: some View {
        if snapshot.tasks.isEmpty {
            VStack(spacing: 4) {
                Image(systemName: "sun.max").font(.title2)
                Text("Nothing for today").font(.caption)
            }
            .foregroundStyle(.secondary)
        } else if family == .systemSmall {
            SmallTodayView(tasks: snapshot.tasks)
        } else {
            MediumTodayView(tasks: snapshot.tasks)
        }
    }
}

/// The count and the first few titles. Small enough for StandBy and CarPlay.
struct SmallTodayView: View {
    let tasks: [WidgetTask]

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text("\(tasks.count)").font(.system(.largeTitle, weight: .bold))
                Text("Today").font(.headline).foregroundStyle(.secondary)
            }
            ForEach(tasks.prefix(3)) { task in
                HStack(spacing: 4) {
                    Circle().fill(WidgetPriority.color(task.priority)).frame(width: 6, height: 6)
                    Text(task.title).font(.caption).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// As many tasks as fit, each with a checkbox that completes it.
struct MediumTodayView: View {
    static let rows = 4
    let tasks: [WidgetTask]

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Today").font(.headline)
                Spacer()
                Text("\(tasks.count)").font(.headline).foregroundStyle(.secondary)
            }
            ForEach(tasks.prefix(Self.rows)) { task in
                HStack(spacing: 8) {
                    Button(intent: CompleteTaskIntent(taskId: task.id)) {
                        Image(systemName: "circle")
                            .foregroundStyle(WidgetPriority.color(task.priority))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Mark \(task.title) as done")
                    Text(task.title).font(.subheadline).lineLimit(1)
                    Spacer(minLength: 0)
                    if task.overdue {
                        Text("Overdue").font(.caption2).foregroundStyle(.red)
                    }
                }
            }
            if tasks.count > Self.rows {
                Text("\(tasks.count - Self.rows) more").font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
    }
}

enum WidgetPriority {
    static func color(_ priority: Int) -> Color {
        switch priority {
        case 1: .red
        case 2: .orange
        case 3: .blue
        default: .gray
        }
    }
}

#Preview(as: .systemMedium) {
    TodayWidget()
} timeline: {
    TodaySnapshot.sample
}

#Preview(as: .systemSmall) {
    TodayWidget()
} timeline: {
    TodaySnapshot.sample
}
