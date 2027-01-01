import MemKit
import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Form {
            Section("Server") {
                Text(Preferences.shared.server?.absoluteString ?? "None")
                    .foregroundStyle(.secondary)
            }
            Section {
                Button("Sync Now") { Task { await model.sync() } }
                    .disabled(model.isSyncing)
            }
            Section {
                Button("Sign Out", role: .destructive) { model.signOut() }
            } footer: {
                Text(
                    "Tasks stay on this iPhone. Changes made while signed out sync when you sign in again to the same server."
                )
            }
        }
        .navigationTitle("Settings")
    }
}
