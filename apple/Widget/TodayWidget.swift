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
        NSTimeZone.default = Preferences.shared.timeZone
        let store = try? WidgetStore.open()
        let focus =
            (try? store?.focus(profileId: Preferences.shared.activeFocusProfileId)) ?? Focus.none
        let entries = (try? store?.today(now: date, focus: focus)) ?? []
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
                .containerBackground(.background, for: .widget)
        }
        .configurationDisplayName("Today")
        .description("Today's tasks, in priority order.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

struct TodayWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let snapshot: TodaySnapshot

    /// The most rows the family could show; fewer are drawn when the text is larger.
    private var maxRows: Int {
        switch family {
        case .systemSmall: 3
        case .systemMedium: 3
        default: 9
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            header
            if snapshot.tasks.isEmpty {
                Spacer(minLength: 0)
                Label("Nothing for today", systemImage: "sun.max")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity)
            } else {
                // Row heights depend on the device and Dynamic Type, so the widget tries the
                // longest list first and falls back to shorter ones instead of overflowing its
                // margins.
                ViewThatFits(in: .vertical) {
                    ForEach((1...min(maxRows, snapshot.tasks.count)).reversed(), id: \.self) {
                        count in
                        list(count)
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func list(_ count: Int) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if family != .systemSmall {
                HStack(spacing: 6) {
                    Text(Self.day(snapshot.date)).fontWeight(.semibold)
                    Text("\(snapshot.tasks.count)").foregroundStyle(.secondary)
                }
                .font(.subheadline)
            }
            ForEach(snapshot.tasks.prefix(count)) { task in
                WidgetTaskRow(task: task, glanceable: family == .systemSmall)
            }
            if snapshot.tasks.count > count {
                Text("\(snapshot.tasks.count - count) more")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }

    private var header: some View {
        HStack(alignment: .center) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text("Today").font(.title3.weight(.bold))
                Text("\(snapshot.tasks.count)").font(.subheadline)
            }
            .foregroundStyle(WidgetTheme.accent)
            Spacer(minLength: 0)
            Link(destination: WidgetTheme.addURL) {
                Image(systemName: "plus")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(.white)
                    .frame(width: 28, height: 28)
                    .background(WidgetTheme.accent, in: .circle)
            }
            .accessibilityLabel("Add task")
        }
    }

    /// "1 Jan · Friday", as the app heads the Today list.
    static func day(_ date: Date) -> String {
        "\(date.formatted(.dateTime.day().month(.abbreviated))) · \(date.formatted(.dateTime.weekday(.wide)))"
    }
}

/// A task with a checkbox that completes it.
struct WidgetTaskRow: View {
    let task: WidgetTask
    /// For the small widget, which CarPlay shows too. WidgetKit doesn't tell a widget it's in the
    /// car, so the small size is always drawn to be read at a glance: larger text and a bigger
    /// target, at the cost of fewer rows on the home screen.
    let glanceable: Bool

    var body: some View {
        HStack(spacing: glanceable ? 8 : 10) {
            Button(intent: CompleteTaskIntent(taskId: task.id)) {
                let color = WidgetPriority.color(task.priority)
                Circle()
                    .strokeBorder(color, lineWidth: 1.5)
                    .background(Circle().fill(color.opacity(0.12)))
                    .frame(width: 20, height: 20)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Mark \(task.title) as done")
            Text(task.title)
                .font(glanceable ? .body.weight(.medium) : .subheadline)
                .lineLimit(1)
            Spacer(minLength: 0)
            if task.overdue, !glanceable {
                Text("Overdue").font(.caption2).foregroundStyle(.red)
            }
        }
    }
}

// The widget extension can't see the app's Theme, so these repeat its values.
enum WidgetTheme {
    static let accent = Color(red: 0.05, green: 0.55, blue: 0.52)
    /// Opens quick add in the app.
    static let addURL = URL(string: "au.id.eftos.myles.mem://add")!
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

#Preview(as: .systemLarge) {
    TodayWidget()
} timeline: {
    TodaySnapshot.sample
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
