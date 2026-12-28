import LocalAuthentication
import Security
import XCTest
@testable import ConsentPolicy

final class ConsentKeyPolicyTests: XCTestCase {
  func testPolicyRequiresCurrentBiometryAndPrivateKeyUse() {
    XCTAssertEqual(ConsentKeyPolicy.flags, [.biometryCurrentSet, .privateKeyUsage])
    XCTAssertFalse(ConsentKeyPolicy.flags.contains(.userPresence))
    XCTAssertFalse(ConsentKeyPolicy.flags.contains(.devicePasscode))
    XCTAssertFalse(ConsentKeyPolicy.flags.contains(.biometryAny))
  }
  func testDeviceOnlyAccessibilityAndECDSAAlgorithm() {
    XCTAssertEqual(ConsentKeyPolicy.accessibility as String, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly as String)
    XCTAssertEqual(ConsentKeyPolicy.algorithm, .ecdsaSignatureMessageX962SHA256)
  }

  func testRevealKeyReadIsNoninteractiveAndLimitedToTheHardwareKey() throws {
    let tag = "pentacle-consent-test-tag"
    let query = ConsentKeyPolicy.publicKeyQuery(tag: tag) as NSDictionary
    let context = try XCTUnwrap(query[kSecUseAuthenticationContext] as? LAContext)
    XCTAssertTrue(context.interactionNotAllowed)
    XCTAssertEqual(query[kSecClass] as? String, kSecClassKey as String)
    XCTAssertEqual(query[kSecAttrKeyType] as? String, kSecAttrKeyTypeECSECPrimeRandom as String)
    XCTAssertEqual(query[kSecAttrKeyClass] as? String, kSecAttrKeyClassPrivate as String)
    XCTAssertEqual(query[kSecAttrTokenID] as? String, kSecAttrTokenIDSecureEnclave as String)
    XCTAssertEqual(query[kSecAttrApplicationTag] as? Data, Data(tag.utf8))
    XCTAssertEqual(query[kSecReturnRef] as? Bool, true)
    XCTAssertNil(query[kSecReturnData])
  }

  func testSigningContextIsFreshWithoutAuthenticationReuseOrFallback() throws {
    let context = ConsentKeyPolicy.freshFaceIDContext()
    let query = ConsentKeyPolicy.revealKeyQuery(tag: "pentacle-consent-test-tag", context: context) as NSDictionary
    XCTAssertTrue((query[kSecUseAuthenticationContext] as? LAContext) === context)
    XCTAssertFalse(ConsentKeyPolicy.freshFaceIDContext() === context)
    XCTAssertEqual(context.touchIDAuthenticationAllowableReuseDuration, 0)
    XCTAssertEqual(context.localizedFallbackTitle, "")
    XCTAssertFalse(context.interactionNotAllowed)
  }
}
