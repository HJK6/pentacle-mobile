struct SecretViewGuardState {
  private var id: String?
  private var covered = false

  mutating func arm(_ candidate: String) -> Bool {
    guard id == nil else { return false }
    id = candidate
    return true
  }

  mutating func cover() -> Bool {
    guard id != nil else { return false }
    covered = true
    return true
  }

  func owns(_ candidate: String) -> Bool {
    id == candidate
  }

  func isVisible(_ candidate: String) -> Bool {
    id == candidate && !covered
  }

  mutating func release(_ candidate: String) -> Bool {
    guard id == candidate else { return false }
    id = nil
    covered = false
    return true
  }
}
