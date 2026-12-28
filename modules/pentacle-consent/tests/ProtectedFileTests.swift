import XCTest
@testable import ConsentPolicy

final class ProtectedFileTests: XCTestCase {
  private let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
  private var folder: URL { root.appendingPathComponent("saved", isDirectory: true) }

  override func tearDown() { try? FileManager.default.removeItem(at: root) }

  func testWritesReplacesAndLeavesNoSecondFile() throws {
    XCTAssertTrue(ProtectedFile.write("first", named: "a.json", in: folder))
    XCTAssertTrue(ProtectedFile.write("zweiter ж", named: "a.json", in: folder))
    XCTAssertEqual(try String(contentsOf: folder.appendingPathComponent("a.json"), encoding: .utf8), "zweiter ж")
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: folder.path), ["a.json"])
    XCTAssertEqual(try folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
  }

  func testAFailureKeepsTheEarlierFile() throws {
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    try "in the way".write(to: folder, atomically: true, encoding: .utf8)
    XCTAssertFalse(ProtectedFile.write("text", named: "a.json", in: folder))
    XCTAssertEqual(try String(contentsOf: folder, encoding: .utf8), "in the way")
  }
}
