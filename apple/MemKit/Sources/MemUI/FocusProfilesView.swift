import MemKit
import SwiftUI

/// Lists the focus profiles, and opens one to edit.
struct FocusProfilesView: View {
    @Environment(AppModel.self) private var model
    @State private var editing: FocusProfileDraft?
    @State private var deleting: FocusProfileItem?

    var body: some View {
        List {
            Section {
                ForEach(model.focusProfiles) { profile in
                    Button {
                        editing = FocusProfileDraft(profile)
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            HStack {
                                Text(profile.name)
                                    .foregroundStyle(Color.primary)
                                if model.focus.profile?.id == profile.id {
                                    Text("On")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(Theme.accent)
                                }
                            }
                            Text(hiddenText(profile))
                                .font(.caption)
                                .foregroundStyle(Color.secondary)
                                .lineLimit(1)
                        }
                    }
                    .swipeActions {
                        Button("Delete", systemImage: "trash") { deleting = profile }
                            .labelStyle(.iconOnly)
                            .tint(.red)
                    }
                    .contextMenu {
                        Button("Delete", systemImage: "trash", role: .destructive) {
                            deleting = profile
                        }
                    }
                }
            } footer: {
                Text(Self.linkHelp)
            }
        }
        .overlay {
            if model.focusProfiles.isEmpty {
                ContentUnavailableView {
                    Label("No focus profiles", systemImage: "moon")
                } description: {
                    Text(
                        "A profile hides categories while a Focus is on, such as Work while you're driving."
                    )
                } actions: {
                    Button("New Profile") { editing = FocusProfileDraft() }
                }
            }
        }
        .toolbar {
            Button("New Profile", systemImage: "plus") { editing = FocusProfileDraft() }
        }
        .sheet(item: $editing) { draft in
            NavigationStack {
                FocusProfileEditor(draft: draft)
            }
            .macSheetSize(height: 520)
        }
        .confirmationDialog(
            "Delete \(deleting?.name ?? "")?",
            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
            titleVisibility: .visible, presenting: deleting
        ) { profile in
            Button("Delete Profile", role: .destructive) { model.deleteFocusProfile(profile.id) }
        } message: { _ in
            Text("A Focus linked to it stops hiding anything.")
        }
        .navigationTitle("Focus Profiles")
        .inlineNavigationTitle()
    }

    private func hiddenText(_ profile: FocusProfileItem) -> String {
        let names = profile.hiddenCategoryIds.compactMap { model.categories[$0]?.name }
        guard !names.isEmpty else { return "Hides nothing" }
        return "Hides \(names.formatted(.list(type: .and)))"
    }

    private static let linkHelp: String = {
        #if os(macOS)
            "To use a profile, open System Settings > Focus, choose a Focus, then add a mem Focus filter."
        #else
            "To use a profile, open Settings > Focus, choose a Focus, then add a mem Focus filter."
        #endif
    }()
}

/// A focus profile being added or edited.
struct FocusProfileDraft: Identifiable {
    let id: String?
    var name = ""
    var hidden: Set<String> = []
    var notifyOnActivate = false

    init() {
        id = nil
    }

    init(_ profile: FocusProfileItem) {
        id = profile.id
        name = profile.name
        hidden = Set(profile.hiddenCategoryIds)
        notifyOnActivate = profile.notifyOnActivate
    }
}

private struct FocusProfileEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State var draft: FocusProfileDraft

    var body: some View {
        let name = draft.name.trimmingCharacters(in: .whitespaces)
        let taken = model.focusProfileNameTaken(name, except: draft.id)
        let inherited = inheritedHidden()
        Form {
            Section {
                TextField("Name", text: $draft.name, prompt: Text("Name"))
                    .labelsHidden()
            } footer: {
                if taken {
                    Text("Another profile already has this name.")
                        .foregroundStyle(.red)
                }
            }

            Section {
                ForEach(model.fullOutline) { row in
                    let byParent = inherited.contains(row.id)
                    Toggle(
                        isOn: Binding(
                            get: { byParent || draft.hidden.contains(row.id) },
                            set: { hide in
                                if hide {
                                    draft.hidden.insert(row.id)
                                } else {
                                    draft.hidden.remove(row.id)
                                }
                            })
                    ) {
                        Label(
                            row.category.name, systemImage: row.category.isInbox ? "tray" : "number"
                        )
                        .padding(.leading, CGFloat(row.depth) * 16)
                    }
                    .disabled(byParent)
                }
            } header: {
                Text("Hide")
            } footer: {
                Text("Hiding a category hides the categories inside it too.")
            }

            Section {
                Toggle("Summarise Today", isOn: $draft.notifyOnActivate)
            } footer: {
                Text(
                    "When a Focus turns this profile on, a notification says how many tasks are left for Today."
                )
            }
        }
        .formStyle(.grouped)
        .navigationTitle(draft.id == nil ? "New Profile" : "Edit Profile")
        .inlineNavigationTitle()
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cancel") { dismiss() }
            }
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") {
                    model.saveFocusProfile(
                        id: draft.id, name: name, hiddenCategoryIds: savedHidden(),
                        notifyOnActivate: draft.notifyOnActivate)
                    dismiss()
                }
                .disabled(name.isEmpty || taken)
            }
        }
    }

    /// Categories hidden because a category above them is.
    private func inheritedHidden() -> Set<String> {
        var result = Set<String>()
        var hiddenAbove: [Int] = []
        for row in model.fullOutline {
            while let depth = hiddenAbove.last, depth >= row.depth {
                hiddenAbove.removeLast()
            }
            if !hiddenAbove.isEmpty {
                result.insert(row.id)
            }
            if draft.hidden.contains(row.id) || !hiddenAbove.isEmpty {
                hiddenAbove.append(row.depth)
            }
        }
        return result
    }

    /// Only the categories chosen directly, leaving out any beneath another chosen one, since
    /// those are hidden anyway.
    private func savedHidden() -> [String] {
        let inherited = inheritedHidden()
        return model.fullOutline.map(\.id).filter {
            draft.hidden.contains($0) && !inherited.contains($0)
        }
    }
}
