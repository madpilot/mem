# Apple clients

- `MemKit/`: the Swift package the apps share: store, sync engine, OAuth client and parser
  bridge.
- `mem.xcodeproj`, `App/`: the iOS app. Sources in `App/` are picked up automatically.

## Build and test

Needs Xcode 26 or later.

```sh
cd apple/MemKit && swift test
xcodebuild build -project apple/mem.xcodeproj -scheme mem \
  -destination 'generic/platform=iOS Simulator'
```

Format with `swift format --in-place --recursive` before committing. CI runs
`swift format lint --strict` on `MemKit` and `App`.

## Run without a server

Debug builds accept a `-demo` launch argument, which opens an in-memory store of sample tasks and
skips signing in. Set it in the scheme's run arguments, or:

```sh
xcrun simctl launch booted com.madpilot.mem -demo
```

SwiftUI previews use the same sample data.

## Signing

The project has no development team set. Pick yours under Signing & Capabilities to run on a
device. The app uses the App Group `group.com.madpilot.mem`, which has to be registered to your
team.
