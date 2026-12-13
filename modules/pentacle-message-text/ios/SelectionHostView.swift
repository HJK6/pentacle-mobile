import ExpoModulesCore
import UIKit

// A block of a transcript row: its identity and its order (spec rule 2).
struct SelectionKey: Equatable {
  let rowId: String
  let blockId: String
  let rowPosition: Int
  let blockPosition: Int

  func sameBlock(_ other: SelectionKey) -> Bool { rowId == other.rowId && blockId == other.blockId }
  func order(_ other: SelectionKey) -> Int {
    rowPosition != other.rowPosition ? rowPosition - other.rowPosition : blockPosition - other.blockPosition
  }
}

// One end of an extended selection, kept by identity so it survives its view leaving the window.
struct SelectionHostEnd {
  let key: SelectionKey
  let offset: Int

  func order(_ other: SelectionHostEnd) -> Int {
    let blocks = key.order(other.key)
    return blocks != 0 ? blocks : offset - other.offset
  }
}

final class SelectionHandleView: UIView {
  let isStart: Bool
  private let stem = UIView()
  private let knob = UIView()

  init(isStart: Bool) {
    self.isStart = isStart
    super.init(frame: CGRect(x: 0, y: 0, width: 28, height: 44))
    isAccessibilityElement = true
    accessibilityIdentifier = isStart ? "selection-handle-start" : "selection-handle-end"
    accessibilityLabel = isStart ? "Selection start" : "Selection end"
    backgroundColor = .clear
    stem.backgroundColor = tintColor
    knob.backgroundColor = tintColor
    knob.layer.cornerRadius = 6
    addSubview(stem)
    addSubview(knob)
  }
  required init?(coder: NSCoder) { fatalError() }

  // The stem over a caret rect in host coordinates; the knob above a start, below an end.
  func place(caret: CGRect) {
    frame = CGRect(x: caret.midX - 14, y: caret.minY, width: 28, height: max(caret.height, 16))
    stem.frame = CGRect(x: 13, y: 0, width: 2, height: bounds.height)
    knob.frame = CGRect(x: 8, y: isStart ? -10 : bounds.height - 2, width: 12, height: 12)
  }

  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    bounds.insetBy(dx: -10, dy: -14).contains(point)
  }
}

// The host around the transcript list. It owns an extended selection whose two ends may lie in
// different MessageTextViews, draws its highlight and handles, and asks JavaScript to copy it.
final class SelectionHostView: ExpoView, UIGestureRecognizerDelegate {
  let onExtendedSelection = EventDispatcher()
  let onExtendedSelectionCopy = EventDispatcher()
  static let registry = NSHashTable<MessageTextView>.weakObjects()
  // The lift UIKit gives a dragged handle above the finger (30–40 pt measured on the simulator).
  static let handleLift: CGFloat = 36
  // How far the dragged handle must be outside its message before the takeover begins. The real
  // lift varies by a few points, so a drop just past a message's edge stays with UIKit, which
  // maps it onto the message's last line (the within-message journey drops 60 pt below a word).
  static let leaveDistance: CGFloat = 28

  private var anchor: SelectionHostEnd?
  private var focus: SelectionHostEnd?
  private let startHandle = SelectionHandleView(isStart: true)
  private let endHandle = SelectionHandleView(isStart: false)
  private lazy var takeover = HandleTakeoverRecognizer(target: self, action: #selector(takeoverChanged(_:)))
  private var displayLink: CADisplayLink?
  private var handleOrigin = CGPoint.zero
  private var menu: AnyObject?
  private var clearRequest = 0
  // A touch that scrolled the list while extended hides the menu until the list comes to rest.
  private var menuAfterScroll = false
  private weak var list: UIScrollView?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    takeover.host = self
    takeover.delegate = self
    takeover.cancelsTouchesInView = false
    takeover.delaysTouchesBegan = false
    takeover.delaysTouchesEnded = false
    addGestureRecognizer(takeover)
    for handle in [startHandle, endHandle] {
      handle.isHidden = true
      handle.addGestureRecognizer(UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:))))
    }
    if #available(iOS 16.0, *) {
      let delegate = ExtendedSelectionMenu(host: self)
      addInteraction(delegate.interaction)
      menu = delegate
    }
  }

  // JavaScript clears the selection by changing this number (rule 7: data changes, composer focus).
  func setClearRequest(_ value: Int) {
    guard value != clearRequest else { return }
    clearRequest = value
    clear()
  }

  // React children (the list) mount below the handles.
  override func didAddSubview(_ subview: UIView) {
    super.didAddSubview(subview)
    if subview !== startHandle && subview !== endHandle {
      bringSubviewToFront(startHandle)
      bringSubviewToFront(endHandle)
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil, startHandle.superview == nil {
      addSubview(startHandle)
      addSubview(endHandle)
    }
    if window == nil { stopTicking() } else if isExtended { startTicking() }
  }

  // The list's frame: handles and carets outside it (under the composer) are not shown.
  var visibleRect: CGRect {
    subviews.first { $0 !== startHandle && $0 !== endHandle }?.frame ?? bounds
  }

  var isExtended: Bool { anchor != nil && focus != nil }
  var isTakingOver: Bool { takeoverSource != nil }

  // Mounted transcript blocks inside this host.
  func blocks() -> [MessageTextView] {
    SelectionHostView.registry.allObjects.filter { $0.window != nil && $0.selectionKey != nil && $0.isDescendant(of: self) }
  }

  func view(for key: SelectionKey) -> MessageTextView? {
    blocks().first { $0.selectionKey.map(key.sameBlock) == true }
  }

  func block(at point: CGPoint) -> MessageTextView? {
    let all = blocks()
    if let hit = all.first(where: { $0.convert($0.bounds, to: self).contains(point) }) { return hit }
    return all.min { distance(point, $0.convert($0.bounds, to: self)) < distance(point, $1.convert($1.bounds, to: self)) }
  }

  private func distance(_ p: CGPoint, _ r: CGRect) -> CGFloat {
    hypot(max(r.minX - p.x, 0, p.x - r.maxX), max(r.minY - p.y, 0, p.y - r.maxY))
  }

  // (start, end) in reading order, whichever end was dragged.
  func ordered() -> (SelectionHostEnd, SelectionHostEnd)? {
    guard let a = anchor, let f = focus else { return nil }
    return a.order(f) <= 0 ? (a, f) : (f, a)
  }

  func begin(anchor: SelectionHostEnd, focus: SelectionHostEnd) {
    self.anchor = anchor
    self.focus = focus
    refresh()
    startTicking()
  }

  // Handles and highlight follow scrolling and remounts every frame while a selection exists.
  private func startTicking() {
    guard displayLink == nil else { return }
    let link = CADisplayLink(target: self, selector: #selector(tick))
    link.add(to: .main, forMode: .common)
    displayLink = link
  }

  private func stopTicking() {
    displayLink?.invalidate()
    displayLink = nil
  }

  func clear() {
    let was = isExtended
    anchor = nil
    focus = nil
    stopTicking()
    dismissMenu()
    for view in blocks() { view.setExtendedHighlight(nil) }
    startHandle.isHidden = true
    endHandle.isHidden = true
    if was { onExtendedSelection(["active": false]) }
  }

  @objc private func tick() {
    refresh()
    guard menuAfterScroll, let list = listScrollView(), !list.isTracking, !list.isDragging, !list.isDecelerating else { return }
    menuAfterScroll = false
    presentMenu()
  }

  // As UIKit does for its own selection: the menu hides while the list scrolls and returns after.
  func touchScrolledWhileExtended() {
    guard isExtended else { return }
    dismissMenu()
    menuAfterScroll = true
  }

  private func listScrollView() -> UIScrollView? {
    if let list { return list }
    var queue = subviews
    while !queue.isEmpty {
      let view = queue.removeFirst()
      if let scroll = view as? UIScrollView, !(view is UITextView) { list = scroll; return scroll }
      queue.append(contentsOf: view.subviews)
    }
    return nil
  }

  // Highlight every mounted block between the ends, and place the handles of mounted ends
  // inside the visible rect. A remounted view is found again by its identity.
  func refresh() {
    guard let (start, end) = ordered() else { return }
    for view in blocks() {
      guard let key = view.selectionKey else { continue }
      let length = view.textLength
      var range: NSRange? = nil
      if key.sameBlock(start.key) && key.sameBlock(end.key) {
        range = NSRange(location: start.offset, length: end.offset - start.offset)
      } else if key.sameBlock(start.key) {
        range = NSRange(location: start.offset, length: max(0, length - start.offset))
      } else if key.sameBlock(end.key) {
        range = NSRange(location: 0, length: min(end.offset, length))
      } else if key.order(start.key) > 0 && key.order(end.key) < 0 {
        range = NSRange(location: 0, length: length)
      }
      view.setExtendedHighlight(range)
    }
    place(startHandle, at: start)
    place(endHandle, at: end)
  }

  private func place(_ handle: SelectionHandleView, at end: SelectionHostEnd) {
    if let caret = view(for: end.key)?.caretRect(at: end.offset, in: self, visible: visibleRect) {
      handle.place(caret: caret)
      handle.isHidden = false
    } else {
      handle.isHidden = true
    }
  }

  // chat:message_selection_extended in JavaScript; offsets are UTF-16.
  func emit(_ phase: String) {
    guard let (start, end) = ordered() else { return }
    onExtendedSelection([
      "active": true, "phase": phase,
      "start_row_id": start.key.rowId, "start_block_id": start.key.blockId, "start_offset": start.offset,
      "start_mounted": view(for: start.key) != nil,
      "end_row_id": end.key.rowId, "end_block_id": end.key.blockId, "end_offset": end.offset,
      "end_mounted": view(for: end.key) != nil,
    ])
  }

  // JavaScript composes the text from the transcript data (composeSelectionCopy), so unmounted rows copy too.
  func copySelection() {
    guard let (start, end) = ordered() else { return }
    onExtendedSelectionCopy([
      "start_row_id": start.key.rowId, "start_block_id": start.key.blockId, "start_offset": start.offset,
      "end_row_id": end.key.rowId, "end_block_id": end.key.blockId, "end_offset": end.offset,
    ])
  }

  // MARK: Second start: "Select more" in the UIKit menu.
  func selectMore(from view: MessageTextView) {
    let range = view.textView.selectedRange
    guard let key = view.selectionKey, range.location != NSNotFound, range.length > 0 else { return }
    view.clearUIKitSelection()
    begin(anchor: SelectionHostEnd(key: key, offset: range.location), focus: SelectionHostEnd(key: key, offset: NSMaxRange(range)))
    emit("select_more")
  }

  // MARK: App-drawn handle drag.
  @objc private func handlePan(_ pan: UIPanGestureRecognizer) {
    guard let handle = pan.view as? SelectionHandleView, let (start, end) = ordered() else { return }
    switch pan.state {
    case .began:
      dismissMenu()
      // The dragged end becomes the focus.
      anchor = handle.isStart ? end : start
      focus = handle.isStart ? start : end
      // A pan begins only after the finger has moved past its slop, so the stem follows the
      // translation from the touch-down point rather than the location at .began.
      handleOrigin = handle.center
      moveFocus(to: dragPoint(pan))
    case .changed:
      moveFocus(to: dragPoint(pan))
    case .ended, .cancelled:
      // The lift can land past the last move event.
      if pan.state == .ended { moveFocus(to: dragPoint(pan)) }
      emit("handle_drag_end")
      presentMenu()
    default: break
    }
  }

  private func dragPoint(_ pan: UIPanGestureRecognizer) -> CGPoint {
    let moved = pan.translation(in: self)
    return CGPoint(x: handleOrigin.x + moved.x, y: handleOrigin.y + moved.y)
  }

  func moveFocus(to point: CGPoint) {
    guard let anchor, let view = block(at: point), let key = view.selectionKey,
          let offset = view.characterOffset(nearest: point, from: self) else { return }
    var next = SelectionHostEnd(key: key, offset: offset)
    // At least one character stays selected.
    if next.order(anchor) == 0 { next = SelectionHostEnd(key: key, offset: min(view.textLength, offset + 1)) }
    focus = next
    refresh()
  }

  func dismissMenu() {
    if #available(iOS 16.0, *) { (menu as? ExtendedSelectionMenu)?.interaction.dismissMenu() }
  }

  // Below the end handle, so the menu does not cover what lies between the ends.
  func presentMenu() {
    guard let (start, end) = ordered() else { return }
    guard let caret = view(for: end.key)?.caretRect(at: end.offset, in: self, visible: visibleRect)
      ?? view(for: start.key)?.caretRect(at: start.offset, in: self, visible: visibleRect) else { return }
    if #available(iOS 16.0, *) {
      let configuration = UIEditMenuConfiguration(identifier: "extended-selection", sourcePoint: CGPoint(x: caret.midX, y: caret.maxY + 12))
      configuration.preferredArrowDirection = .up
      (menu as? ExtendedSelectionMenu)?.interaction.presentEditMenu(with: configuration)
    }
  }

  // MARK: First start: take over a UIKit handle drag that leaves its text view.
  private(set) var takeoverSource: MessageTextView?
  private var takeoverKeep = 0
  // Offset from the finger to the dragged caret at touch start.
  private var takeoverGrab = CGPoint.zero

  func effective(_ point: CGPoint) -> CGPoint {
    CGPoint(x: point.x + takeoverGrab.x, y: point.y + takeoverGrab.y - SelectionHostView.handleLift)
  }

  func takeoverTouchBegan(_ touch: UITouch) -> Bool {
    if touch.view is SelectionHandleView { return false }
    // The edit menu's own buttons are not transcript taps.
    if let view = touch.view, String(describing: type(of: view)).contains("Menu") { return false }
    // A touch elsewhere while extended clears on a tap (decided at touch end).
    if isExtended { return true }
    // Which block holds a UIKit selection, and is the touch near one of its ends?
    let point = touch.location(in: self)
    guard let source = blocks().first(where: { $0.textView.selectedRange.location != NSNotFound && $0.textView.selectedRange.length > 0 }) else { return false }
    let range = source.textView.selectedRange
    guard let startCaret = source.caretRect(at: range.location, in: self, visible: visibleRect),
          let endCaret = source.caretRect(at: NSMaxRange(range), in: self, visible: visibleRect) else { return false }
    let ds = distance(point, startCaret.insetBy(dx: -4, dy: -4)), de = distance(point, endCaret.insetBy(dx: -4, dy: -4))
    guard min(ds, de) <= 36 else { return false }
    takeoverSource = source
    // The end that is not dragged stays.
    takeoverKeep = de <= ds ? range.location : NSMaxRange(range)
    let dragged = de <= ds ? endCaret : startCaret
    takeoverGrab = CGPoint(x: dragged.midX - point.x, y: dragged.midY - point.y)
    return true
  }

  @objc private func takeoverChanged(_ recognizer: HandleTakeoverRecognizer) {
    let point = recognizer.location(in: self)
    switch recognizer.state {
    case .began:
      guard let source = takeoverSource, let key = source.selectionKey, let touch = recognizer.trackedTouch else { return }
      // Cancel UIKit's own handle drag in this touch; this recognizer keeps the touch.
      for other in touch.gestureRecognizers ?? [] where other !== recognizer {
        if let view = other.view, view.isDescendant(of: source) {
          other.isEnabled = false
          other.isEnabled = true
        }
      }
      source.clearUIKitSelection()
      let kept = SelectionHostEnd(key: key, offset: takeoverKeep)
      begin(anchor: kept, focus: kept)
      moveFocus(to: effective(point))
      emit("takeover")
    case .changed:
      moveFocus(to: effective(point))
    case .ended:
      moveFocus(to: effective(point))
      emit("takeover_end")
      presentMenu()
      takeoverSource = nil
    case .cancelled, .failed:
      takeoverSource = nil
    default: break
    }
  }

  // A touch the takeover recognizer kept but never recognized leaves no source behind.
  func takeoverReset() { takeoverSource = nil }

  // Only once the dragged handle has left the source's text onto another block.
  func takeoverShouldBegin(at point: CGPoint) -> Bool {
    guard let source = takeoverSource else { return false }
    let handle = effective(point)
    guard distance(handle, source.convert(source.bounds, to: self)) >= SelectionHostView.leaveDistance else { return false }
    return blocks().contains { $0 !== source && $0.convert($0.bounds, to: self).contains(handle) }
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
    // Never together with a list or horizontal scroller pan; always with text interactions and RN's touch handler.
    if let view = other.view, view is UIScrollView, !(view is UITextView) { return false }
    return true
  }
}

final class HandleTakeoverRecognizer: UIGestureRecognizer {
  weak var host: SelectionHostView?
  weak var trackedTouch: UITouch?
  private var startPoint = CGPoint.zero
  private var extendedTap = false

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    guard trackedTouch == nil, touches.count == 1, let touch = touches.first, let host, host.takeoverTouchBegan(touch) else {
      if trackedTouch == nil { state = .failed }
      return
    }
    trackedTouch = touch
    startPoint = touch.location(in: host)
    extendedTap = host.isExtended
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
    guard let touch = trackedTouch, touches.contains(touch), let host else { return }
    let point = touch.location(in: host)
    if extendedTap {
      if hypot(point.x - startPoint.x, point.y - startPoint.y) > 10 { state = .failed }
      return
    }
    if state == .possible {
      if host.takeoverShouldBegin(at: point) { state = .began }
    } else {
      state = .changed
    }
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    guard let touch = trackedTouch, touches.contains(touch) else { return }
    if extendedTap {
      extendedTap = false
      host?.clear()
      state = .failed
      return
    }
    state = state == .possible ? .failed : .ended
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    state = state == .possible ? .failed : .cancelled
  }

  override func reset() {
    super.reset()
    // A touch on an extended selection that was not a tap scrolled the list.
    if extendedTap { host?.touchScrolledWhileExtended() }
    host?.takeoverReset()
    trackedTouch = nil
    extendedTap = false
  }
}

@available(iOS 16.0, *)
final class ExtendedSelectionMenu: NSObject, UIEditMenuInteractionDelegate {
  weak var host: SelectionHostView?
  lazy var interaction = UIEditMenuInteraction(delegate: self)
  init(host: SelectionHostView) { self.host = host }

  func editMenuInteraction(_ interaction: UIEditMenuInteraction, menuFor configuration: UIEditMenuConfiguration,
                           suggestedActions: [UIMenuElement]) -> UIMenu? {
    guard let host, host.isExtended else { return nil }
    return UIMenu(children: [UIAction(title: "Copy") { [weak host] _ in host?.copySelection() }])
  }
}
