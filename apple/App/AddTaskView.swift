import MemKit
import SwiftUI

/// Quick add: one line of text the parser reads as it's typed, with chips to set or change what
/// it found. Stays open after adding, for the next task.
struct AddTaskView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var text = AttributedString()
    @State private var priority: Int?
    @State private var categoryId: String?
    @State private var doDate = DateChoice.parsed
    @State private var deadline = DateChoice.parsed
    @State private var picking: DateField?
    @FocusState private var focused: Bool

    /// A date from the chips replaces whatever the text says.
    enum DateChoice: Equatable {
        case parsed
        case chosen(TaskDate?)

        func resolve(_ parsed: TaskDate?) -> TaskDate? {
            switch self {
            case .parsed: parsed
            case .chosen(let date): date
            }
        }
    }

    enum DateField: String, Identifiable {
        case doDate = "Do Date"
        case deadline = "Deadline"

        var id: String { rawValue }
    }

    var body: some View {
        let plain = String(text.characters)
        let draft = model.preview(plain).map(adjusted)
        VStack(alignment: .leading, spacing: 12) {
            TextEditor(text: $text)
                .focused($focused)
                .scrollContentBackground(.hidden)
                .frame(height: 56)
                .overlay(alignment: .topLeading) {
                    if plain.isEmpty {
                        Text("Water the plants tomorrow #home !!2")
                            .foregroundStyle(.tertiary)
                            .padding(.top, 8)
                            .padding(.leading, 5)
                            .allowsHitTesting(false)
                    }
                }
                .onChange(of: plain) { _, latest in
                    // Return adds the task; a title never needs a line break.
                    if latest.contains("\n") {
                        text = AttributedString(latest.replacingOccurrences(of: "\n", with: ""))
                        save()
                    } else {
                        highlight(latest)
                    }
                }
            HStack(spacing: 8) {
                ScrollView(.horizontal) {
                    HStack(spacing: 8) { chips(draft) }
                }
                .scrollIndicators(.hidden)
                Button(action: save) {
                    Image(systemName: "arrow.up")
                        .font(.body.weight(.semibold))
                        .frame(width: 36, height: 36)
                }
                .buttonStyle(.glassProminent)
                .buttonBorderShape(.circle)
                .disabled(
                    draft?.title.isEmpty ?? plain.trimmingCharacters(in: .whitespaces).isEmpty
                )
                .accessibilityLabel("Add task")
            }
        }
        .padding(.horizontal)
        .padding(.top, 20)
        .tint(Theme.accent)
        .presentationDetents([.height(150)])
        .presentationDragIndicator(.hidden)
        .onAppear { focused = true }
        .sheet(item: $picking) { field in
            ScheduleSheet(
                title: field.rawValue,
                date: field == .doDate ? draft?.doDate : draft?.deadline
            ) { date in
                switch field {
                case .doDate: doDate = .chosen(date)
                case .deadline: deadline = .chosen(date)
                }
            }
        }
    }

    @ViewBuilder
    private func chips(_ draft: TaskDraft?) -> some View {
        let dueDate = draft?.doDate
        Chip(
            title: dueDate.map { TaskDateText.describe($0) } ?? "Date", systemImage: "calendar",
            color: dueDate.map { TaskDateText.tone($0).color }
        ) { picking = .doDate }
        let chosenPriority = draft?.priority ?? 3
        Menu {
            Picker("Priority", selection: priorityBinding(chosenPriority)) {
                ForEach(1...4, id: \.self) { level in
                    Label("Priority \(level)", systemImage: "flag.fill")
                        .tint(Priority.color(level))
                        .tag(level)
                }
            }
        } label: {
            ChipLabel(
                title: Priority.name(chosenPriority), systemImage: "flag",
                color: chosenPriority < 4 ? Priority.color(chosenPriority) : nil)
        }
        let category = draft?.categoryId.flatMap { model.categories[$0] }
        Menu {
            Picker("Category", selection: categoryBinding(draft?.categoryId)) {
                ForEach(model.outline) { row in
                    Text(String(repeating: "   ", count: row.depth) + row.category.name)
                        .tag(Optional(row.category.id))
                }
            }
        } label: {
            ChipLabel(
                title: category?.name ?? "Inbox",
                systemImage: category.map { $0.isInbox ? "tray" : "number" } ?? "tray",
                color: nil)
        }
        let due = draft?.deadline
        Chip(
            title: due.map { TaskDateText.describe($0) } ?? "Deadline",
            systemImage: "flag.checkered",
            color: due.map { TaskDateText.tone($0).color }
        ) { picking = .deadline }
    }

    private func priorityBinding(_ current: Int) -> Binding<Int> {
        Binding(get: { current }, set: { priority = $0 })
    }

    private func categoryBinding(_ current: String?) -> Binding<String?> {
        Binding(get: { current }, set: { categoryId = $0 })
    }

    private func adjusted(_ draft: TaskDraft) -> TaskDraft {
        var draft = draft
        if let priority {
            draft.priority = priority
        }
        if let categoryId {
            draft.categoryId = categoryId
        }
        draft.doDate = doDate.resolve(draft.doDate)
        draft.deadline = deadline.resolve(draft.deadline)
        return draft
    }

    /// Tints the tokens the parser recognised, so you can see what it will take out of the title.
    private func highlight(_ plain: String) {
        var styled = AttributedString(plain)
        for match in model.preview(plain)?.matches ?? [] {
            guard let range = match.range(in: plain), let styledRange = Range(range, in: styled)
            else { continue }
            styled[styledRange].foregroundColor = Theme.accent
            styled[styledRange].backgroundColor = Theme.accent.opacity(0.15)
        }
        // Setting the same text again would move the cursor to the end on every keystroke.
        if styled != text {
            text = styled
        }
    }

    private func save() {
        let plain = String(text.characters).trimmingCharacters(in: .whitespaces)
        guard !plain.isEmpty else { return }
        model.add(plain, adjust: adjusted)
        text = AttributedString()
        priority = nil
        categoryId = nil
        doDate = .parsed
        deadline = .parsed
    }
}

private struct Chip: View {
    let title: String
    let systemImage: String
    let color: Color?
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ChipLabel(title: title, systemImage: systemImage, color: color)
        }
        .buttonStyle(.plain)
    }
}

private struct ChipLabel: View {
    let title: String
    let systemImage: String
    let color: Color?

    var body: some View {
        Label(title, systemImage: systemImage)
            .labelStyle(CompactLabelStyle())
            .font(.subheadline)
            .foregroundStyle(color ?? .secondary)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .overlay(Capsule().strokeBorder(.quaternary))
    }
}

#Preview {
    Color.clear.sheet(isPresented: .constant(true)) {
        AddTaskView()
    }
    .environment(AppModel.demo())
}
