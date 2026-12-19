import CoreML
import FluidAudio
import Foundation

private struct Request: Decodable {
    let audioPath: String
}

private struct Response: Encodable {
    var text: String? = nil
    var error: String? = nil
}

@main
struct Parakeet {
    static func main() async throws {
        guard CommandLine.arguments.count == 2 else {
            throw CocoaError(.fileReadInvalidFileName)
        }
        let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        var manager: AsrManager?
        while let line = readLine() {
            let response: Response
            do {
                let request = try JSONDecoder().decode(Request.self, from: Data(line.utf8))
                if manager == nil {
                    manager = try await loadModel(from: directory)
                }
                let result = try await manager!.transcribe(URL(fileURLWithPath: request.audioPath))
                response = Response(text: result.text)
            } catch {
                response = Response(error: error.localizedDescription)
            }
            var data = try JSONEncoder().encode(response)
            data.append(0x0A)
            try FileHandle.standardOutput.write(contentsOf: data)
        }
    }

    private static func loadModel(from directory: URL) async throws -> AsrManager {
        let config = MLModelConfiguration()
        config.computeUnits = .cpuAndNeuralEngine
        let preprocessing = MLModelConfiguration()
        preprocessing.computeUnits = .cpuOnly
        let vocabulary = try JSONDecoder().decode(
            [String: String].self,
            from: Data(contentsOf: directory.appendingPathComponent("parakeet_vocab.json"))
        )
        let tokens = Dictionary(uniqueKeysWithValues: vocabulary.compactMap { key, value in
            Int(key).map { ($0, value) }
        })
        let models = try await AsrModels(
            encoder: MLModel.load(contentsOf: directory.appendingPathComponent("Encoder_v2.mlmodelc"), configuration: config),
            preprocessor: MLModel.load(contentsOf: directory.appendingPathComponent("Preprocessor.mlmodelc"), configuration: preprocessing),
            decoder: MLModel.load(contentsOf: directory.appendingPathComponent("Decoder.mlmodelc"), configuration: config),
            joint: MLModel.load(contentsOf: directory.appendingPathComponent("JointDecisionv3.mlmodelc"), configuration: config),
            configuration: config,
            vocabulary: tokens,
            version: .v3
        )
        let manager = AsrManager()
        try await manager.initialize(models: models)
        return manager
    }
}
