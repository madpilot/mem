# Apple clients

- `MemKit/`: the Swift package the apps share. It has two targets:
  - `MemKit`: store, sync engine, OAuth client and parser bridge, with no SwiftUI, for the Watch
    too.
  - `MemUI`: the SwiftUI the iPhone, iPad and Mac apps share, with `AppModel`. It builds for
    iOS and macOS, so `swift test` on a Mac catches an iOS-only API in a shared view. Put a
    platform difference in `Platform.swift` or a small `#if os` block in the view.
- `mem.xcodeproj`, `App/`: the iOS app's shell: the app entry point and the delegate for
  pushes. Sources in `App/` are picked up automatically.
- `Mac/`: the macOS app's shell, the `mem-macOS` scheme. It shares the bundle ID with the iOS
  app, so the two are one purchase.
- `Widget/`: the Today widget extension. The `MemWidget` and `MemWidget-macOS` targets both build
  it, one embedded in each app.
- `Assets.xcassets`: the app icon for both apps. Its sources and the web versions are in
  `design/icons`.

## Build and test

Needs Xcode 26 or later.

```sh
cd apple/MemKit && swift test
xcodebuild build -project apple/mem.xcodeproj -scheme mem \
  -destination 'generic/platform=iOS Simulator'
xcodebuild build -project apple/mem.xcodeproj -scheme mem-macOS -destination 'platform=macOS'
```

Format with `swift format --in-place --recursive` before committing. CI runs
`swift format lint --strict` on `MemKit`, `App`, `Mac` and `Widget`.

## Run without a server

Debug builds accept a `-demo` launch argument, which opens an in-memory store of sample tasks and
skips signing in. Set it in the scheme's run arguments, or:

```sh
xcrun simctl launch booted au.id.eftos.myles.mem -demo
open -n path/to/mem.app --args -demo
```

SwiftUI previews use the same sample data.

## Run against a local server without signing in

Debug builds also accept a server and a refresh token issued to the `mem-ios` client, which skips
the sign-in sheet:

```sh
xcrun simctl launch booted au.id.eftos.myles.mem \
  -debugServer http://localhost:3001 -debugRefreshToken <token>
```

The simulator gets a real APNs token, so the app registers with the server's `/v1/devices`.
`simctl push` can't deliver a silent push, though, so the push handler needs a device to test.

## Signing

The project names no development team. Set yours in a file git ignores:

```sh
cp Config/Signing.example.xcconfig Config/Signing.xcconfig
```

Then put your team ID in it. Every target inherits it through `Config/Base.xcconfig`. Don't pick a
team under Signing & Capabilities: Xcode writes that into the project file, which would commit it.

The app uses the App Group `group.au.id.eftos.myles.mem`, which has to be registered to your team.
In App Store Connect, the iPhone and Mac apps share one app record, `6855100662`, because they
share the bundle ID `au.id.eftos.myles.mem`.

The Mac app is sandboxed and uses the same App Group and keychain group, which ad-hoc signing
can't carry. To run it unsigned, pass an entitlements file with only
`com.apple.security.app-sandbox` and `com.apple.security.network.client` as
`CODE_SIGN_ENTITLEMENTS`; it then runs in demo mode but can't sign in.

## Release to TestFlight

```sh
scripts/testflight.sh            # both apps, from origin/main
scripts/testflight.sh macos      # or ios
scripts/testflight.sh all <ref>  # another commit or branch
```

It archives a clean copy of the commit, signs with your `Signing.xcconfig` team, and uploads with
the Apple ID signed in to Xcode under Settings > Accounts. Each build gets a UTC timestamp as its
build number, so the project's `CURRENT_PROJECT_VERSION` stays at 1. Bump `MARKETING_VERSION` in
the project for a new version.
