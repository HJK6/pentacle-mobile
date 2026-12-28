import CryptoKit
import ExpoModulesCore
import Foundation
import LocalAuthentication
import Security

public class PentacleConsentModule: Module {
  private let secretViewGuard = SecretViewForegroundGuard()

  public func definition() -> ModuleDefinition {
    Name("PentacleConsent")
    Function("armSecretViewGuard") { self.secretViewGuard.arm() }
    Function("isSecretViewGuardVisible") { (id: String) in self.secretViewGuard.isVisible(id) }
    Function("releaseSecretViewGuard") { (id: String) in self.secretViewGuard.release(id) }

    Function("writeProtectedFile") { (folder: URL, name: String, text: String) in
      ProtectedFile.write(text, named: name, in: folder)
    }

    AsyncFunction("createKey") { () throws -> [String: String] in
      let context = try self.faceIDContext()
      var error: Unmanaged<CFError>?
      guard let access = SecAccessControlCreateWithFlags(nil, ConsentKeyPolicy.accessibility,
                                                        ConsentKeyPolicy.flags, &error) else {
        throw self.failure("key_creation_failed")
      }
      let tag = "pentacle-consent-" + UUID().uuidString
      let attributes: [String: Any] = [
        kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
        kSecAttrKeySizeInBits as String: 256,
        kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
        kSecPrivateKeyAttrs as String: [
          kSecAttrIsPermanent as String: true,
          kSecAttrApplicationTag as String: Data(tag.utf8),
          kSecAttrAccessControl as String: access,
          kSecUseAuthenticationContext as String: context
        ]
      ]
      guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, &error),
            let spki = ConsentKeyPolicy.spki(of: key) else {
        throw self.failure("key_creation_failed")
      }
      return ["keyTag": tag, "spki": spki.base64EncodedString()]
    }
    AsyncFunction("publicKey") { (tag: String) throws -> String in
      guard tag.hasPrefix("pentacle-consent-") else { throw self.failure("invalid_input") }
      let key = try self.revealKey(ConsentKeyPolicy.publicKeyQuery(tag: tag))
      guard let spki = ConsentKeyPolicy.spki(of: key) else { throw self.failure("key_unavailable") }
      return spki.base64EncodedString()
    }
    AsyncFunction("signSecretReveal") { (tag: String, fingerprint: String, bytesBase64: String, expiresAt: Double) throws -> String in
      guard tag.hasPrefix("pentacle-consent-"), let bytes = Data(base64Encoded: bytesBase64),
            !bytes.isEmpty, expiresAt.isFinite else { throw self.failure("invalid_input") }
      guard Date().timeIntervalSince1970 < expiresAt else { throw self.failure("expired") }
      let context = try self.faceIDContext()
      defer { context.invalidate() }
      context.localizedReason = "Show this Pentacle value"
      let key = try self.revealKey(ConsentKeyPolicy.revealKeyQuery(tag: tag, context: context))
      guard let spki = ConsentKeyPolicy.spki(of: key),
            SHA256.hash(data: spki).map({ String(format: "%02x", $0) }).joined() == fingerprint else {
        throw self.failure("key_unavailable")
      }
      guard Date().timeIntervalSince1970 < expiresAt else { throw self.failure("expired") }
      let signed = try self.signature(key, bytes: bytes)
      guard Date().timeIntervalSince1970 < expiresAt else { throw self.failure("expired") }
      return signed
    }
    AsyncFunction("signConsent") { (tag: String, bytesBase64: String) throws -> String in
      guard tag.hasPrefix("pentacle-consent-"), let bytes = Data(base64Encoded: bytesBase64) else {
        throw self.failure("invalid_input")
      }
      let context = try self.faceIDContext()
      context.localizedReason = "Approve this Pentacle action"
      var result: CFTypeRef?
      let status = SecItemCopyMatching([
        kSecClass: kSecClassKey, kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
        kSecAttrApplicationTag: Data(tag.utf8), kSecReturnRef: true,
        kSecUseAuthenticationContext: context
      ] as CFDictionary, &result)
      if status == errSecUserCanceled { throw self.failure("cancelled") }
      guard status == errSecSuccess, let result else { throw self.failure("key_invalidated") }
      let key = result as! SecKey
      return try self.signature(key, bytes: bytes)
    }
  }

  private func revealKey(_ query: CFDictionary) throws -> SecKey {
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query, &result)
    if status == errSecUserCanceled { throw failure("cancelled") }
    guard status == errSecSuccess, let result, CFGetTypeID(result) == SecKeyGetTypeID() else {
      throw failure("key_unavailable")
    }
    return (result as! SecKey)
  }

  private func signature(_ key: SecKey, bytes: Data) throws -> String {
    var error: Unmanaged<CFError>?
    guard let signature = SecKeyCreateSignature(key, ConsentKeyPolicy.algorithm, bytes as CFData, &error) else {
      if let error = error?.takeRetainedValue(), CFErrorGetCode(error) == Int(errSecUserCanceled) {
        throw failure("cancelled")
      }
      throw failure("signing_failed")
    }
    return (signature as Data).base64EncodedString()
  }

  private func faceIDContext() throws -> LAContext {
    let context = ConsentKeyPolicy.freshFaceIDContext()
    var error: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) else {
      if error?.code == LAError.biometryLockout.rawValue { throw failure("biometry_lockout") }
      throw failure("biometry_unavailable")
    }
    guard context.biometryType == .faceID else { throw failure("face_id_required") }
    return context
  }

  private func failure(_ code: String) -> NSError {
    NSError(domain: "PentacleConsent", code: 1, userInfo: [NSLocalizedDescriptionKey: code])
  }
}
