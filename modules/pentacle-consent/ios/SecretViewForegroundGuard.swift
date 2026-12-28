#if canImport(UIKit)
import QuartzCore
import UIKit

// Keep the obscuring views installed across reactivation until the card has cleared its value.
final class SecretViewForegroundGuard {
  private var state = SecretViewGuardState()
  private var observers: [NSObjectProtocol] = []
  private var covers: [ObjectIdentifier: UIView] = [:]

  private let windowProvider: () -> [UIWindow]
  private let canPresent: () -> Bool
  private let after: (TimeInterval, @escaping () -> Void) -> Void

  init(windows: @escaping () -> [UIWindow] = {
    let app = UIApplication.shared
    let windows = app.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap { $0.windows }
    return windows.isEmpty ? app.windows : windows
  }, canPresent: @escaping () -> Bool = {
    let app = UIApplication.shared
    return app.applicationState == .active && app.isProtectedDataAvailable
  }, after: @escaping (TimeInterval, @escaping () -> Void) -> Void = { delay, work in
    // DispatchTime counts uptime, so a wall clock step cannot move these deadlines.
    DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
  }) {
    self.windowProvider = windows
    self.canPresent = canPresent
    self.after = after
  }

  func arm() -> String? {
    onMain {
      let id = UUID().uuidString
      guard canPresent(), state.arm(id) else { return nil }
      let center = NotificationCenter.default
      observers = [
        UIApplication.willResignActiveNotification,
        UIApplication.didEnterBackgroundNotification,
        UIScene.willDeactivateNotification,
        UIScene.didEnterBackgroundNotification,
        UIApplication.protectedDataWillBecomeUnavailableNotification,
      ].map { name in
        center.addObserver(forName: name, object: nil, queue: nil) { [weak self] _ in
          self?.cover()
        }
      }
      after(60) { [weak self] in
        self?.conceal(id)
      }
      after(90) { [weak self] in
        self?.expire(id)
      }
      return id
    }
  }

  func isVisible(_ id: String) -> Bool {
    onMain {
      if !canPresent() { coverOnMain() }
      return state.isVisible(id)
    }
  }

  func release(_ id: String) {
    onMain {
      // A covered release can arrive before React has removed the display.
      if state.owns(id) && !state.isVisible(id) { concealDisplays() }
      guard state.release(id) else { return }
      let center = NotificationCenter.default
      observers.forEach { center.removeObserver($0) }
      observers.removeAll()
      covers.values.forEach { $0.removeFromSuperview() }
      covers.removeAll()
    }
  }

  deinit {
    let center = NotificationCenter.default
    observers.forEach { center.removeObserver($0) }
  }

  // JS removes the value at 60 seconds. This hides it at 60 seconds of uptime
  // from arming even if JS is stalled or its timers have stopped.
  func conceal(_ id: String) {
    onMain {
      guard state.owns(id) else { return }
      concealDisplays()
    }
  }

  // If JS died before clearing the card, hide any remaining display before
  // removing the window covers. A stale timer cannot touch a new presentation.
  func expire(_ id: String) {
    onMain {
      guard state.owns(id) else { return }
      concealDisplays()
      release(id)
    }
  }

  private func concealDisplays() {
    func hide(_ view: UIView) {
      if view.accessibilityIdentifier == "secret-view-display" {
        if !view.isHidden {
          view.isHidden = true
          view.addSubview(SecretViewConcealedMarker())
        }
        return
      }
      view.subviews.forEach(hide)
    }
    windowProvider().forEach { hide($0) }
  }

  private func cover() {
    onMain { coverOnMain() }
  }

  private func coverOnMain() {
    guard state.cover() else { return }
    let windows = windowProvider()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    for window in windows where !window.isHidden {
      let key = ObjectIdentifier(window)
      if let cover = covers[key], cover.superview === window {
        window.bringSubviewToFront(cover)
        continue
      }
      let cover = UIView(frame: window.bounds)
      cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      cover.backgroundColor = .black
      cover.isOpaque = true
      cover.accessibilityViewIsModal = true
      window.addSubview(cover)
      covers[key] = cover
    }
    CATransaction.commit()
    CATransaction.flush()
  }

  private func onMain<T>(_ body: () -> T) -> T {
    if Thread.isMainThread { return body() }
    return DispatchQueue.main.sync(execute: body)
  }
}

// React reuses native views and does not reset isHidden. Show a concealed view
// again once React has taken it off the screen, so its next use is not invisible.
private final class SecretViewConcealedMarker: UIView {
  init() {
    super.init(frame: .zero)
    isHidden = true
    isUserInteractionEnabled = false
  }

  required init?(coder: NSCoder) {
    return nil
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window == nil, let display = superview else { return }
    display.isHidden = false
    DispatchQueue.main.async { [weak self] in
      self?.removeFromSuperview()
    }
  }
}
#endif
