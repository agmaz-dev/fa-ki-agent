// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "FaKiAgentParakeet",
    platforms: [.macOS(.v14)],
    dependencies: [
        .package(url: "https://github.com/FluidInference/FluidAudio.git", exact: "0.9.0"),
    ],
    targets: [
        .executableTarget(
            name: "FaKiAgentParakeet",
            dependencies: [.product(name: "FluidAudio", package: "FluidAudio")]
        ),
    ]
)
