import AVFoundation
import ExpoModulesCore
import UIKit

/// The camera hands over its own format, HEVC or H.264 by the phone's settings. Apple applies an export preset only to
/// films from the photo library, so a recording gets the same one here: H.264, 1920x1080, MP4.
public final class PentacleVideoExportModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PentacleVideoExport")

    AsyncFunction("convert") { (source: URL) async throws -> [String: Any] in
      let folder = try FileManager.default.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
      let target = folder.appendingPathComponent("recording-\(UUID().uuidString).mp4")
      // iOS stops an export when the app leaves the screen. It starts again when the app is back.
      while true {
        do {
          try await export(source, to: target)
          break
        } catch let error as AVError where error.code == .operationInterrupted {
          try? FileManager.default.removeItem(at: target)
          await untilActive()
        } catch {
          try? FileManager.default.removeItem(at: target)
          throw error
        }
      }
      do {
        guard let track = try await AVURLAsset(url: target).loadTracks(withMediaType: .video).first else { throw VideoExportError.unreadable }
        let (size, transform) = try await track.load(.naturalSize, .preferredTransform)
        let shown = size.applying(transform)
        return ["uri": target.absoluteString, "width": abs(shown.width), "height": abs(shown.height)]
      } catch {
        try? FileManager.default.removeItem(at: target)
        throw error
      }
    }
  }
}

private func export(_ source: URL, to target: URL) async throws {
  guard let session = AVAssetExportSession(asset: AVURLAsset(url: source), presetName: AVAssetExportPreset1920x1080) else {
    throw VideoExportError.unreadable
  }
  session.outputFileType = .mp4
  session.outputURL = target
  await session.export()
  if session.status != .completed { throw session.error ?? VideoExportError.unreadable }
}

@MainActor private func untilActive() async {
  while UIApplication.shared.applicationState != .active {
    try? await Task.sleep(nanoseconds: 300_000_000)
  }
}

private enum VideoExportError: Error { case unreadable }
