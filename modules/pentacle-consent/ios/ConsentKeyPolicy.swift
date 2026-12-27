import Foundation
import LocalAuthentication
import Security

public enum ConsentKeyPolicy {
  public static let flags: SecAccessControlCreateFlags = [.privateKeyUsage, .biometryCurrentSet]
  public static let accessibility = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
  public static let algorithm = SecKeyAlgorithm.ecdsaSignatureMessageX962SHA256

  // RFC 5480 SubjectPublicKeyInfo for a P-256 uncompressed public point.
  private static let spkiPrefix: [UInt8] = [
    0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01,
    0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00
  ]

  static func spki(uncompressedPoint raw: Data) -> Data? {
    guard raw.count == 65, raw.first == 0x04 else { return nil }
    return Data(spkiPrefix) + raw
  }

  static func spki(of key: SecKey) -> Data? {
    guard let publicKey = SecKeyCopyPublicKey(key),
          let raw = SecKeyCopyExternalRepresentation(publicKey, nil) as Data? else { return nil }
    return spki(uncompressedPoint: raw)
  }

  static func revealKeyQuery(tag: String, context: LAContext) -> CFDictionary {
    [
      kSecClass: kSecClassKey,
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeyClass: kSecAttrKeyClassPrivate,
      kSecAttrTokenID: kSecAttrTokenIDSecureEnclave,
      kSecAttrApplicationTag: Data(tag.utf8),
      kSecReturnRef: true,
      kSecUseAuthenticationContext: context
    ] as CFDictionary
  }

  static func publicKeyQuery(tag: String) -> CFDictionary {
    let context = LAContext()
    context.interactionNotAllowed = true
    return revealKeyQuery(tag: tag, context: context)
  }

  static func freshFaceIDContext() -> LAContext {
    let context = LAContext()
    context.localizedFallbackTitle = ""
    context.touchIDAuthenticationAllowableReuseDuration = 0
    return context
  }
}
