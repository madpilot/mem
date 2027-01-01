import AuthenticationServices
import MemKit
import SwiftUI

struct SignInView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @Environment(\.colorScheme) private var colorScheme
    @State private var address = ""
    @State private var signingIn = false
    @FocusState private var addressFocused: Bool

    var body: some View {
        ZStack {
            background.ignoresSafeArea()
            ScrollView {
                VStack(spacing: 36) {
                    brand
                    card
                }
                .frame(maxWidth: 400)
                .padding(.horizontal, 24)
                .padding(.vertical, 48)
                .frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
            .defaultScrollAnchor(.center)
        }
        #if os(macOS)
            .toolbarBackground(.hidden, for: .windowToolbar)
            .toolbar(removing: .title)
            // Only on the Mac: on a phone it would raise the keyboard over the screen before
            // anyone has seen it.
            .onAppear { addressFocused = true }
        #endif
    }

    private var cardBackground: Color {
        // Pure black in dark mode looks like a hole in the teal, so raise it to the grey the
        // system uses for grouped content.
        #if os(iOS)
            colorScheme == .dark ? Color(uiColor: .secondarySystemBackground) : .white
        #else
            colorScheme == .dark ? Color(nsColor: .controlBackgroundColor) : .white
        #endif
    }

    private var background: some View {
        // The icon's teal, darkening towards the bottom so the white card has something to lift
        // off. Dark mode uses the icon's dark background instead.
        LinearGradient(
            colors: colorScheme == .dark
                ? [Color(hex: 0x1A3B3C), Color(hex: 0x10282A)]
                : [Color(hex: 0x4A968F), Color(hex: 0x3F8A84), Color(hex: 0x2F6F6A)],
            startPoint: .top,
            endPoint: .bottom)
    }

    private var brand: some View {
        VStack(spacing: 18) {
            MemMark()
                .frame(width: 112)
                .shadow(color: .black.opacity(0.15), radius: 12, y: 6)
            VStack(spacing: 6) {
                Text("mem")
                    .font(.system(size: 44, weight: .bold, design: .rounded))
                Text("Sign in to your mem server.")
                    .font(.title3)
                    .opacity(0.85)
            }
            .foregroundStyle(.white)
        }
        .accessibilityElement(children: .combine)
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 8) {
                Text("Server address")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.secondary)
                TextField(
                    "Server address", text: $address,
                    prompt: Text(verbatim: "https://mem.example.com")
                )
                .labelsHidden()
                .textFieldStyle(.plain)
                .font(.body)
                .textContentType(.URL)
                .urlEntry()
                .autocorrectionDisabled()
                .focused($addressFocused)
                .onSubmit(signIn)
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .background(.quaternary.opacity(0.6), in: .rect(cornerRadius: 12))
                .overlay {
                    RoundedRectangle(cornerRadius: 12)
                        .strokeBorder(
                            addressFocused ? Color(hex: 0x3F8A84) : .clear, lineWidth: 2)
                }
                .animation(.easeOut(duration: 0.15), value: addressFocused)
            }

            if let notice = model.notice {
                Label(notice, systemImage: "exclamationmark.triangle.fill")
                    .font(.callout)
                    .foregroundStyle(.red)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Button(action: signIn) {
                ZStack {
                    // Both stay laid out so the button keeps its size while signing in.
                    Text("Sign In").opacity(signingIn ? 0 : 1)
                    ProgressView()
                        .controlSize(.small)
                        .tint(.white)
                        .opacity(signingIn ? 1 : 0)
                }
                .font(.headline)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 6)
            }
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.roundedRectangle(radius: 12))
            .controlSize(.large)
            .tint(Color(hex: 0x3F8A84))
            .keyboardShortcut(.defaultAction)
            .disabled(ServerAddress.parse(address) == nil || signingIn)
        }
        .padding(24)
        .background(cardBackground, in: .rect(cornerRadius: 24))
        .shadow(color: .black.opacity(0.18), radius: 24, y: 12)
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

#if DEBUG
    #Preview {
        SignInView()
            .environment(AppModel.demo())
    }
#endif
