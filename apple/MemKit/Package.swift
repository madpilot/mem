// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "MemKit",
    platforms: [.iOS(.v26), .watchOS(.v26), .macOS(.v26)],
    products: [
        .library(name: "MemKit", targets: ["MemKit"]),
        .library(name: "MemUI", targets: ["MemUI"]),
    ],
    dependencies: [
        .package(url: "https://github.com/groue/GRDB.swift.git", exact: "7.12.1")
    ],
    targets: [
        .target(
            name: "MemKit",
            dependencies: [.product(name: "GRDB", package: "GRDB.swift")],
            resources: [.copy("Resources/generated/parser.js")]
        ),
        // The SwiftUI shared by the iPhone, iPad and Mac apps. MemKit stays free of it for the
        // Watch.
        .target(name: "MemUI", dependencies: ["MemKit"]),
        .testTarget(name: "MemKitTests", dependencies: ["MemKit"]),
    ]
)
