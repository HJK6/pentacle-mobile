import Foundation

/// A file that iOS keeps encrypted while the phone is locked, in a folder that no backup takes.
enum ProtectedFile {
  /// The text goes into a file only after that file has proved its protection. False: the earlier file is unchanged.
  static func write(_ text: String, named name: String, in folder: URL) -> Bool {
    let files = FileManager.default
    var folder = folder
    let new = folder.appendingPathComponent(name + ".new")
    let complete: [FileAttributeKey: Any] = [.protectionKey: FileProtectionType.complete]
    do {
      try files.createDirectory(at: folder, withIntermediateDirectories: true, attributes: complete)
      var backup = URLResourceValues()
      backup.isExcludedFromBackup = true
      try folder.setResourceValues(backup)
      guard try folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true else { return false }
      try? files.removeItem(at: new)
      guard files.createFile(atPath: new.path, contents: nil, attributes: complete), isProtected(new) else {
        try? files.removeItem(at: new)
        return false
      }
      let handle = try FileHandle(forWritingTo: new)
      defer { try? handle.close() }
      try handle.write(contentsOf: Data(text.utf8))
      try handle.synchronize()
      // A rename keeps the protection of the new file and replaces the earlier one in one step.
      guard rename(new.path, folder.appendingPathComponent(name).path) == 0 else {
        try? files.removeItem(at: new)
        return false
      }
      return true
    } catch {
      try? files.removeItem(at: new)
      return false
    }
  }

  private static func isProtected(_ file: URL) -> Bool {
    #if os(iOS) && !targetEnvironment(simulator)
    let attributes = try? FileManager.default.attributesOfItem(atPath: file.path)
    return attributes?[.protectionKey] as? FileProtectionType == .complete
    #else
    // Neither the simulator nor macOS has these classes.
    return true
    #endif
  }
}
