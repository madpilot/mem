import MemKit
import SwiftUI

struct AddTaskView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        let draft = model.preview(text)
        NavigationStack {
            Form {
                TextField("Buy milk tomorrow #errands !!2", text: $text, axis: .vertical)
                    .focused($focused)
                    .onSubmit(save)
                if let draft {
                    Section("Will be added as") {
                        LabeledContent("Title", value: draft.title)
                        LabeledContent(
                            "Category",
                            value: draft.categoryId.flatMap { model.categories[$0]?.name }
                                ?? "Inbox")
                        LabeledContent("Priority", value: Priority.name(draft.priority))
                        if let doDate = draft.doDate {
                            LabeledContent("Do", value: TaskDateText.describe(doDate))
                        }
                        if let deadline = draft.deadline {
                            LabeledContent("Deadline", value: TaskDateText.describe(deadline))
                        }
                    }
                }
            }
            .navigationTitle("New Task")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", role: .cancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add", role: .confirm, action: save)
                        .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .onAppear { focused = true }
        }
        .presentationDetents([.medium, .large])
    }

    private func save() {
        guard !text.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        model.add(text)
        dismiss()
    }
}

#Preview {
    AddTaskView()
        .environment(AppModel.demo())
}
