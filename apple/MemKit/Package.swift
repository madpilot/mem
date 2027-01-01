// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "MemKit",
    platforms: [.iOS(.v26), .watchOS(.v26), .macOS(.v26)],
    products: [
        .library(name: "MemKit", targets: ["MemKit"])
    ],
    targets: [
        .target(
            name: "MemKit",
            resources: [.copy("Resources/generated/parser.js")]
        ),
        .testTarget(name: "MemKitTests", dependencies: ["MemKit"]),
    ]
)
