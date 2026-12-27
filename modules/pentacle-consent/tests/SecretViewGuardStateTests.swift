import XCTest
@testable import ConsentPolicy

final class SecretViewGuardStateTests: XCTestCase {
  func testInterruptionCoversUntilTheMatchingCardReleases() {
    var state = SecretViewGuardState()
    XCTAssertTrue(state.arm("first"))
    XCTAssertTrue(state.isVisible("first"))
    XCTAssertTrue(state.cover())
    XCTAssertFalse(state.isVisible("first"))
    XCTAssertFalse(state.release("other"))
    XCTAssertFalse(state.arm("other"))
    XCTAssertTrue(state.cover())
    XCTAssertTrue(state.release("first"))
    XCTAssertTrue(state.arm("other"))
    XCTAssertTrue(state.isVisible("other"))
  }

  func testCancelledPresentationReleasesEvenIfItWasNeverCovered() {
    var state = SecretViewGuardState()
    XCTAssertFalse(state.cover())
    XCTAssertTrue(state.arm("first"))
    XCTAssertTrue(state.release("first"))
    XCTAssertFalse(state.cover())
    XCTAssertTrue(state.arm("second"))
    XCTAssertFalse(state.release("first"))
    XCTAssertTrue(state.isVisible("second"))
  }
}

#if canImport(UIKit)
import UIKit

final class SecretViewWindowTests: XCTestCase {
  @MainActor
  func testResignCoversAndTimeoutConcealsAnAbandonedDisplay() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    let display = UIView(frame: window.bounds)
    display.accessibilityIdentifier = "secret-view-display"
    window.addSubview(display)
    window.isHidden = false
    defer { window.isHidden = true }
    let guardView = SecretViewForegroundGuard(windows: { [window] }, canPresent: { true })
    let id = try XCTUnwrap(guardView.arm())
    NotificationCenter.default.post(name: UIApplication.willResignActiveNotification, object: nil)
    XCTAssertFalse(guardView.isVisible(id))
    let cover = try XCTUnwrap(window.subviews.last)
    XCTAssertEqual(cover.backgroundColor, UIColor.black)
    XCTAssertTrue(cover.isOpaque && cover.accessibilityViewIsModal)
    guardView.expire(id)
    XCTAssertTrue(display.isHidden)
    XCTAssertNil(cover.superview)
    let next = try XCTUnwrap(guardView.arm())
    guardView.expire(id)
    XCTAssertTrue(guardView.isVisible(next))
    guardView.release(next)
  }

  @MainActor
  private func displayWindow() -> (UIWindow, UIView) {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    let display = UIView(frame: window.bounds)
    display.accessibilityIdentifier = "secret-view-display"
    window.addSubview(display)
    window.isHidden = false
    return (window, display)
  }

  @MainActor
  func testArmSchedulesConcealAtSixtyAndReleaseAtNinetySeconds() throws {
    let (window, display) = displayWindow()
    defer { window.isHidden = true }
    var scheduled: [(TimeInterval, () -> Void)] = []
    let guardView = SecretViewForegroundGuard(windows: { [window] }, canPresent: { true },
                                              after: { delay, work in scheduled.append((delay, work)) })
    let id = try XCTUnwrap(guardView.arm())
    XCTAssertEqual(scheduled.map { $0.0 }, [60, 90])
    XCTAssertFalse(display.isHidden)
    scheduled[0].1()
    XCTAssertTrue(display.isHidden)
    XCTAssertTrue(guardView.isVisible(id))
    scheduled[1].1()
    XCTAssertFalse(guardView.isVisible(id))

    // Stale timers from the first presentation cannot touch the next one.
    let (nextWindow, nextDisplay) = displayWindow()
    defer { nextWindow.isHidden = true }
    let next = SecretViewForegroundGuard(windows: { [nextWindow] }, canPresent: { true },
                                         after: { delay, work in scheduled.append((delay, work)) })
    let first = try XCTUnwrap(next.arm())
    next.release(first)
    let second = try XCTUnwrap(next.arm())
    scheduled[2].1()
    scheduled[3].1()
    XCTAssertFalse(nextDisplay.isHidden)
    XCTAssertTrue(next.isVisible(second))
    next.release(second)
  }

  @MainActor
  func testCoveredReleaseConcealsTheDisplayBeforeRemovingTheCover() throws {
    let (window, display) = displayWindow()
    defer { window.isHidden = true }
    let guardView = SecretViewForegroundGuard(windows: { [window] }, canPresent: { true }, after: { _, _ in })
    let id = try XCTUnwrap(guardView.arm())
    NotificationCenter.default.post(name: UIApplication.willResignActiveNotification, object: nil)
    let cover = try XCTUnwrap(window.subviews.last)
    XCTAssertFalse(display.isHidden)
    guardView.release(id)
    XCTAssertTrue(display.isHidden)
    XCTAssertNil(cover.superview)
    // Once React detaches the view it is shown again, so a reused view is not left invisible.
    display.removeFromSuperview()
    XCTAssertFalse(display.isHidden)
  }

  @MainActor
  func testUncoveredReleaseLeavesTheDisplayToTheCard() throws {
    let (window, display) = displayWindow()
    defer { window.isHidden = true }
    let guardView = SecretViewForegroundGuard(windows: { [window] }, canPresent: { true }, after: { _, _ in })
    let id = try XCTUnwrap(guardView.arm())
    guardView.release(id)
    XCTAssertFalse(display.isHidden)
  }
}
#endif
