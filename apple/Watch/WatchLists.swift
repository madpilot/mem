import MemKit
import SwiftUI

/// A list the Watch can open, and add a task to.
enum WatchList: Hashable {
    case inbox
    case today
    case upcoming
    case category(String)

    /// Where a complication's tap lands.
    static let todayURL = URL(string: "mem://today")!
}

/// The root: Today, Inbox and Upcoming, then the category tree.
struct WatchHomeView: View {
    @Environment(WatchModel.self) private var model

    var body: some View {
        List {
            NavigationLink(value: WatchList.today) {
                CountedLabel(title: "Today", systemImage: "star", count: model.today.count)
            }
            NavigationLink(value: WatchList.inbox) {
                CountedLabel(title: "Inbox", systemImage: "tray", count: model.inbox.count)
            }
            NavigationLink(value: WatchList.upcoming) {
                Label("Upcoming", systemImage: "calendar")
            }
            if !model.outline.isEmpty {
                Section("Categories") {
                    ForEach(model.outline) { row in
                        NavigationLink(value: WatchList.category(row.id)) {
                            CountedLabel(
                                title: row.category.name, systemImage: "number",
                                count: model.counts[row.id] ?? 0
                            )
                            .padding(.leading, CGFloat(row.depth) * 10)
                        }
                    }
                }
            }
            if let error = model.syncError {
                Text(error)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .navigationTitle(model.focus.profile?.name ?? "mem")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                // From the home screen a task has no list to belong to yet, so it lands in the
                // Inbox unless its text names a date or category.
                TextFieldLink(prompt: Text("New task")) {
                    Label("Add Task", systemImage: "plus")
                } onSubmit: { text in
                    model.add(text, to: .inbox)
                }
            }
        }
        .navigationDestination(for: WatchList.self) { list in
            WatchListView(list: list)
        }
        .navigationDestination(for: WatchTaskRef.self) { ref in
            WatchTaskDetail(ref: ref)
        }
    }
}

/// A list's name, with its open task count on the trailing edge, as `badge` does elsewhere.
private struct CountedLabel: View {
    let title: String
    let systemImage: String
    let count: Int

    var body: some View {
        HStack {
            Label(title, systemImage: systemImage)
                .lineLimit(1)
            Spacer(minLength: 4)
            if count > 0 {
                Text(count, format: .number)
                    .foregroundStyle(.secondary)
            }
        }
    }
}

/// One list's open tasks, with a button to add to it.
struct WatchListView: View {
    @Environment(WatchModel.self) private var model
    let list: WatchList

    var body: some View {
        List {
            switch list {
            case .today:
                ForEach(model.today) { entry in
                    WatchTaskRow(task: entry.task, overdue: entry.overdue)
                }
            case .inbox:
                ForEach(model.inbox) { task in
                    WatchTaskRow(task: task)
                }
            case .upcoming:
                ForEach(model.upcoming) { day in
                    Section(DayText.relative(day.date)) {
                        ForEach(day.tasks) { task in
                            WatchTaskRow(task: task)
                        }
                    }
                }
            case .category(let id):
                ForEach(model.tasks(inCategory: id)) { task in
                    WatchTaskRow(task: task)
                }
            }
        }
        .overlay {
            if isEmpty {
                ContentUnavailableView(emptyText, systemImage: "checkmark.circle")
            }
        }
        .navigationTitle(title)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                TextFieldLink(prompt: Text("New task")) {
                    Label("Add Task", systemImage: "plus")
                } onSubmit: { text in
                    model.add(text, to: list)
                }
            }
        }
    }

    private var title: String {
        switch list {
        case .today: "Today"
        case .inbox: "Inbox"
        case .upcoming: "Upcoming"
        case .category(let id): model.categoryNames[id] ?? "Category"
        }
    }

    private var isEmpty: Bool {
        switch list {
        case .today: model.today.isEmpty
        case .inbox: model.inbox.isEmpty
        case .upcoming: model.upcoming.isEmpty
        case .category(let id): model.tasks(inCategory: id).isEmpty
        }
    }

    private var emptyText: String {
        switch list {
        case .today: "Nothing for today"
        case .upcoming: "Nothing coming up"
        case .inbox, .category: "No open tasks"
        }
    }
}

/// A task, with its priority's colour on the checkbox. Tapping it opens the task; swiping marks
/// it done.
struct WatchTaskRow: View {
    @Environment(WatchModel.self) private var model
    let task: TaskItem
    var overdue = false

    var body: some View {
        NavigationLink(value: WatchTaskRef(id: task.id)) {
            HStack(spacing: 10) {
                Image(systemName: "circle")
                    .foregroundStyle(WatchPriority.color(task.priority))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(task.title)
                        .lineLimit(2)
                    if overdue {
                        Text("Overdue")
                            .font(.caption2)
                            .foregroundStyle(.red)
                    }
                }
            }
        }
        .swipeActions(edge: .leading) {
            Button("Done", systemImage: "checkmark") {
                model.complete(task)
            }
            .tint(.green)
        }
    }
}
