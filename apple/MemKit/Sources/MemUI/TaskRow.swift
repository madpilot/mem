import MemKit
import SwiftUI

struct TaskRow: View {
    /// Where a row's title starts: past the 22-point checkbox and the 12-point gap after it.
    static let titleInset: CGFloat = 34

    @Environment(AppModel.self) private var model
    @Environment(\.isInSplitLayout) private var isInSplitLayout
    let task: TaskItem
    /// Shown on the right, where the list isn't already one category's.
    var category: CategoryItem? = nil
    var showsNotes = false
    /// Leaves out the do date where a section header already names the day.
    var hidesDoDate = false
    /// The tasks in this row's section, in the order shown. Rows in a list can be dragged to
    /// reorder them; a row without one, such as a search result, can't.
    var list: [TaskItem] = []
    /// Indented beneath its parent, which names it, so the row doesn't.
    var isNested = false
    var progress: SubTaskProgress? = nil
    /// Set where the row's sub-tasks can be hidden: whether they are, and how to flip it.
    var collapse: SubTaskCollapse? = nil
    @State private var scheduling = false
    @State private var askingAboutSubTasks = false
    @State private var height: CGFloat = 52
    @State private var choosingDeadline = false

    var body: some View {
        let selecting = model.selection != nil
        let isSelected = model.selection?.contains(task.id) ?? false
        // Picking as the Mac does shows in the row's highlight; touch selection has circles.
        let tapsToSelect = selecting && (!isInSplitLayout || model.selectsByTapping)
        HStack(alignment: .top, spacing: 12) {
            if tapsToSelect {
                SelectCircle(isSelected: isSelected)
            } else {
                CheckCircle(priority: task.priority, isCompleted: task.isCompleted) {
                    toggle()
                }
                .labelStyle(.iconOnly)
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(task.title)
                    .strikethrough(task.isCompleted)
                    .foregroundStyle(task.isCompleted ? .secondary : .primary)
                if showsNotes, let notes = task.notes, !notes.isEmpty {
                    Text(notes)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                details
            }
            if let collapse {
                Spacer(minLength: 0)
                Button(
                    collapse.isCollapsed ? "Show Sub-tasks" : "Hide Sub-tasks",
                    systemImage: "chevron.down"
                ) {
                    withAnimation { collapse.toggle() }
                }
                .labelStyle(.iconOnly)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.secondary)
                .rotationEffect(.degrees(collapse.isCollapsed ? -90 : 0))
                .buttonStyle(.plain)
                .padding(.top, 3)
            }
        }
        .padding(.vertical, 4)
        .padding(.leading, isNested ? 34 : 0)
        .contentShape(.rect)
        .modifier(
            RowTap(readsKeys: isInSplitLayout, tapsToSelect: tapsToSelect) { click in
                if tapsToSelect {
                    model.toggleSelected(task.id)
                } else if isInSplitLayout {
                    model.click(task.id, click)
                } else {
                    model.editing = AppModel.EditingTask(id: task.id)
                }
            }
        )
        .onGeometryChange(for: CGFloat.self) {
            $0.size.height
        } action: {
            height = $0
        }
        .listRowBackground(
            DropLines(
                above: model.taskDrag?.lineAbove == task.id ? lineDepth : nil,
                below: model.taskDrag?.lineBelow == task.id ? lineDepth : nil,
                background: isSelected || model.editing?.id == task.id
                    ? Color.selectedRowBackground : Color.rowBackground)
        )
        .modifier(
            TaskDragSource(taskId: task.id, isEnabled: !selecting && !list.isEmpty, model: model)
        )
        .onDrop(
            of: [.text], delegate: TaskRowDrop(task: task, list: list, height: height, model: model)
        )
        .swipeActions(edge: .leading) {
            if !selecting {
                Button(task.isCompleted ? "Not Done" : "Done", systemImage: "checkmark") {
                    toggle()
                }
                .labelStyle(.iconOnly)
                .tint(Theme.today)
            }
        }
        .swipeActions(edge: .trailing) {
            if !selecting {
                Button("Delete", systemImage: "trash", role: .destructive) { model.delete(task) }
                    .labelStyle(.iconOnly)
                    .tint(.red)
                Button("Schedule", systemImage: "calendar") { scheduling = true }
                    .labelStyle(.iconOnly)
                    .tint(.purple)
            }
        }
        .contextMenu {
            if !selecting {
                menu
            }
        }
        .subTaskCompletion(task, isPresented: $askingAboutSubTasks)
        .sheet(isPresented: $scheduling) {
            ScheduleSheet(title: "Do Date", date: task.doDate) { date in
                model.edit(task.id, .doDate(date))
            }
        }
        .sheet(isPresented: $choosingDeadline) {
            ScheduleSheet(title: "Deadline", date: task.deadline) { date in
                model.edit(task.id, .deadline(date))
            }
        }
        // Last, so a Mac's list picks the row by it; a wrapping modifier after it hides it.
        .tag(task.id)
    }

    private var lineDepth: Int { isNested ? 1 : 0 }

    private func toggle() {
        if model.asksAboutSubTasks(task) {
            askingAboutSubTasks = true
        } else {
            model.toggle(task)
        }
    }

    @ViewBuilder
    private var menu: some View {
        Button("Select Task", systemImage: "checkmark.circle") { model.startSelecting(task.id) }
        Divider()
        Button("Schedule", systemImage: "calendar") { scheduling = true }
        Menu("Move To…", systemImage: "arrow.right.circle") {
            CategoryPicker(selection: task.categoryId) { model.edit(task.id, .category($0)) }
        }
        Button("Deadline", systemImage: "flag.checkered") { choosingDeadline = true }
        Menu("Priority", systemImage: "flag") {
            PriorityPicker(selection: task.priority) { model.edit(task.id, .priority($0)) }
        }
        Divider()
        Button("Duplicate Task", systemImage: "plus.square.on.square") { model.duplicate(task) }
        Button("Delete Task", systemImage: "trash", role: .destructive) { model.delete(task) }
    }

    @ViewBuilder
    private var details: some View {
        let hasAlarm = model.alarmedTaskIds.contains(task.id)
        let doDate = hidesDoDate ? nil : task.doDate
        let parent = isNested ? nil : task.parentTaskId.flatMap { model.task(id: $0) }
        if doDate != nil || task.deadline != nil || hasAlarm || category != nil
            || progress != nil || parent != nil
        {
            HStack(spacing: 6) {
                if let progress {
                    Label("\(progress.done)/\(progress.total)", systemImage: "list.bullet.indent")
                        .accessibilityLabel("\(progress.done) of \(progress.total) sub-tasks done")
                }
                if let doDate {
                    Label(TaskDateText.describe(doDate), systemImage: "calendar")
                        .foregroundStyle(TaskDateText.tone(doDate).color)
                }
                if let deadline = task.deadline {
                    Label(TaskDateText.describe(deadline), systemImage: "flag")
                        .foregroundStyle(TaskDateText.tone(deadline).color)
                }
                if hasAlarm {
                    Image(systemName: "alarm")
                        .accessibilityLabel("Has an alarm")
                }
                if let parent {
                    Label(parent.title, systemImage: "arrow.turn.left.up")
                        .lineLimit(1)
                        .accessibilityLabel("Sub-task of \(parent.title)")
                }
                Spacer(minLength: 8)
                if let category {
                    CategoryLabel(category: category)
                }
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            .labelStyle(CompactLabelStyle())
        }
    }
}

/// A tap on a row. Where it `readsKeys`, Command and Shift make it a Command- or Shift-click.
private struct RowTap: ViewModifier {
    let readsKeys: Bool
    /// After Select Task, where a tap adds the task to those picked or takes it out.
    let tapsToSelect: Bool
    let action: (ListSelection.Click) -> Void

    func body(content: Content) -> some View {
        #if os(macOS)
            // A Mac's TaskList picks its rows itself: a tap would take the mouse-down the row's
            // drag starts from. After Select Task the rows can't be dragged, and the list doesn't
            // report a click on a row already among several picked, so the row takes its taps.
            if tapsToSelect {
                content.onTapGesture { action(.plain) }
            } else {
                content
            }
        #else
            // The UIKit recognizer is kept to the split layout: the iPhone keeps SwiftUI's tap,
            // which its swipes and buttons are tuned around.
            if readsKeys {
                content.gesture(KeyedTap(action: action))
            } else {
                content.onTapGesture { action(.plain) }
            }
        #endif
    }
}

/// The round checkbox, ringed and tinted in the task's priority colour.
struct CheckCircle: View {
    let priority: Int
    let isCompleted: Bool
    let action: () -> Void

    var body: some View {
        let color = Priority.color(priority)
        Button(action: action) {
            ZStack {
                Circle()
                    .fill(color.opacity(isCompleted ? 1 : 0.12))
                Circle()
                    .strokeBorder(color, lineWidth: priority < 4 ? 2 : 1.5)
                if isCompleted {
                    Image(systemName: "checkmark")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(.white)
                }
            }
            .frame(width: 22, height: 22)
            .padding(.top, 1)
            .contentShape(.rect.inset(by: -8))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(isCompleted ? "Mark as not done" : "Mark as done")
    }
}

private struct TaskDragSource: ViewModifier {
    let taskId: String
    let isEnabled: Bool
    let model: AppModel

    func body(content: Content) -> some View {
        if isEnabled {
            content.listRowDrag {
                model.taskDrag = AppModel.TaskDrag(id: taskId)
                return NSItemProvider(object: taskId as NSString)
            }
        } else {
            content
        }
    }
}

private struct TaskRowDrop: DropDelegate {
    let task: TaskItem
    let list: [TaskItem]
    let height: CGFloat
    let model: AppModel

    func validateDrop(info: DropInfo) -> Bool {
        dragged != nil
    }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        guard var drag = model.taskDrag, let moved = dragged else {
            return DropProposal(operation: .forbidden)
        }
        let remaining = list.filter { $0.id != moved.id }
        var gap: Int?
        if let index = remaining.firstIndex(where: { $0.id == task.id }) {
            gap = info.location.y < height / 2 ? index : index + 1
        }
        // Over the dragged task itself, or in a gap outside its category and priority: no line,
        // and the drop is refused, so the task stays where it was.
        let drop = gap.flatMap { Today.taskDrop(of: moved, atGap: $0, in: remaining) }
        drag.drop = drop
        drag.lineAbove = nil
        drag.lineBelow = nil
        if let gap, drop != nil {
            if gap < remaining.count {
                drag.lineAbove = remaining[gap].id
            } else {
                drag.lineBelow = remaining.last?.id
            }
        }
        if drag != model.taskDrag {
            model.taskDrag = drag
        }
        return DropProposal(operation: drop == nil ? .forbidden : .move)
    }

    func dropExited(info: DropInfo) {
        model.taskDrag?.drop = nil
        model.taskDrag?.lineAbove = nil
        model.taskDrag?.lineBelow = nil
    }

    func performDrop(info: DropInfo) -> Bool {
        defer { model.taskDrag = nil }
        guard let drag = model.taskDrag, let drop = drag.drop else { return false }
        model.moveTask(drag.id, to: drop)
        return true
    }

    // Only a task from this section can drop here: a task's order doesn't carry across days.
    private var dragged: TaskItem? {
        model.taskDrag.flatMap { drag in list.first { $0.id == drag.id } }
    }
}

/// The circle a row shows in selection mode, filled and ticked when the task is picked.
private struct SelectCircle: View {
    let isSelected: Bool

    var body: some View {
        ZStack {
            if isSelected {
                Circle().fill(Theme.accent)
                Image(systemName: "checkmark")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.white)
            } else {
                Circle().strokeBorder(.tertiary, lineWidth: 1.5)
            }
        }
        .frame(width: 22, height: 22)
        .padding(.top, 1)
        .accessibilityLabel(isSelected ? "Selected" : "Not selected")
    }
}

struct CategoryLabel: View {
    let category: CategoryItem

    var body: some View {
        HStack(spacing: 3) {
            Text(category.name)
            Image(systemName: category.isInbox ? "tray" : "number")
        }
        .lineLimit(1)
    }
}

/// An icon hugging its title, tighter than the system label.
struct CompactLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 3) {
            configuration.icon
            configuration.title
        }
    }
}

/// Whether a parent row's sub-tasks are hidden, and how to flip it.
struct SubTaskCollapse {
    let isCollapsed: Bool
    let toggle: () -> Void
}

extension View {
    /// Asks whether completing a task with open sub-tasks completes them too.
    func subTaskCompletion(_ task: TaskItem, isPresented: Binding<Bool>) -> some View {
        modifier(SubTaskCompletion(task: task, isPresented: isPresented))
    }
}

private struct SubTaskCompletion: ViewModifier {
    @Environment(AppModel.self) private var model
    let task: TaskItem
    @Binding var isPresented: Bool

    func body(content: Content) -> some View {
        let open = model.subTaskProgress(of: task.id)?.open ?? 0
        content.confirmationDialog(
            open == 1 ? "Complete its sub-task too?" : "Complete its \(open) sub-tasks too?",
            isPresented: $isPresented, titleVisibility: .visible
        ) {
            Button("Complete All") { model.complete(task, includingSubTasks: true) }
            Button("Only This Task") { model.complete(task, includingSubTasks: false) }
        }
    }
}
