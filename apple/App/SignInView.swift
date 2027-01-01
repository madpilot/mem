import AuthenticationServices
import MemKit
import SwiftUI

struct SignInView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var address = ""
    @State private var signingIn = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("https://mem.example.com", text: $address)
                        .textContentType(.URL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .onSubmit(signIn)
                } header: {
                    Text("Server")
                } footer: {
                    Text("The address of your mem server.")
                }
                if let notice = model.notice {
                    Section {
                        Text(notice).foregroundStyle(.red)
                    }
                }
                Section {
                    Button(action: signIn) {
                        if signingIn {
                            ProgressView()
                        } else {
                            Text("Sign In")
                        }
                    }
                    .disabled(ServerAddress.parse(address) == nil || signingIn)
                }
            }
            .navigationTitle("mem")
        }
    }

    private func signIn() {
        guard let server = ServerAddress.parse(address) else { return }
        signingIn = true
        Task {
            await model.signIn(server: server) { url in
                // Ephemeral, so the sign-in doesn't leave a cookie in Safari: each sign-in
                // asks for both factors anyway.
                try await webAuthenticationSession.authenticate(
                    using: url,
                    callback: .customScheme("au.id.eftos.myles.mem"),
                    preferredBrowserSession: .ephemeral,
                    additionalHeaderFields: [:])
            }
            signingIn = false
        }
    }
}
