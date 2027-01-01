import MemKit
import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        switch model.phase {
        case .signedOut:
            SignInView()
        case .signedIn:
            SignedInView()
        }
    }
}

private struct SignedInView: View {
    @Environment(AppModel.self) private var model
    @State private var adding = false

    var body: some View {
        TabView {
            Tab("Today", systemImage: "sun.max") {
                NavigationStack { TodayView() }
            }
            Tab("Categories", systemImage: "folder") {
                NavigationStack { CategoriesView() }
            }
            Tab("Settings", systemImage: "gear") {
                NavigationStack { SettingsView() }
            }
        }
        // An overlay, not a safe-area inset: the floating tab bar isn't part of the TabView's
        // safe area, so an inset lands on top of it.
        .overlay(alignment: .bottom) {
            if let notice = model.notice {
                NoticeBanner(text: notice)
                    .padding(.bottom, 140)
            }
        }
        .overlay(alignment: .bottomTrailing) {
            Button {
                adding = true
            } label: {
                Image(systemName: "plus")
                    .font(.title2.weight(.semibold))
                    .frame(width: 56, height: 56)
            }
            .buttonStyle(.glassProminent)
            .clipShape(Circle())
            .padding(.trailing, 20)
            .padding(.bottom, 72)
            .accessibilityLabel("Add task")
        }
        .sheet(isPresented: $adding) {
            AddTaskView()
        }
        .sheet(item: Bindable(model).customSnooze) { snooze in
            SnoozeView(alarmId: snooze.id)
        }
    }
}

struct NoticeBanner: View {
    @Environment(AppModel.self) private var model
    let text: String

    var body: some View {
        HStack {
            Text(text)
                .font(.footnote)
            Spacer()
            Button("Dismiss", systemImage: "xmark") { model.notice = nil }
                .labelStyle(.iconOnly)
        }
        .padding(12)
        .background(.thinMaterial, in: .rect(cornerRadius: 12))
        .padding(.horizontal)
    }
}

/// Picks a time to snooze an alarm until, for the notification's "Snooze Until…" action.
struct SnoozeView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let alarmId: String
    @State private var until = Date().addingTimeInterval(60 * 60)

    var body: some View {
        NavigationStack {
            Form {
                DatePicker("Remind me at", selection: $until, in: Date()...)
                    .datePickerStyle(.graphical)
            }
            .navigationTitle("Snooze")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", role: .cancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Snooze", role: .confirm) {
                        model.snooze(alarmId: alarmId, until: until)
                        dismiss()
                    }
                }
            }
        }
    }
}
