// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "CapgoCapacitorMediaSession",
    platforms: [.iOS(.v16)],
    products: [
        .library(
            name: "CapgoCapacitorMediaSession",
            targets: ["MediaSessionPlugin"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor.git", from: "9.0.0")
    ],
    targets: [
        .target(
            name: "MediaSessionPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor")
            ],
            path: "ios/Sources/MediaSessionPlugin"),
        .testTarget(
            name: "MediaSessionPluginTests",
            dependencies: ["MediaSessionPlugin"],
            path: "ios/Tests/MediaSessionPluginTests")
    ]
)
