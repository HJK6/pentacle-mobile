import ExpoModulesCore
import UIKit

// UIKit owns the word recognizer, drag handles, edit menu and Copy operation.
final class MessageTextView: ExpoView, UITextViewDelegate {
  let textView = UITextView(frame: .zero)
  let onContentSize = EventDispatcher()
  let onLinkPress = EventDispatcher()
  let onSelectionChange = EventDispatcher()
  let onFontError = EventDispatcher()
  private(set) var contentIdentity = ""
  // Order of this block in the transcript selection host (spec rule 2); nil outside it.
  var selectionRowId: String?
  var selectionRowPosition: Int?
  var selectionBlockPosition: Int?
  private let highlightLayer = CAShapeLayer()
  private var lastMeasurement = CGSize.zero
  private var applyingContent = false
  private var lastRange = NSRange(location: NSNotFound, length: 0)

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    textView.isEditable = false
    textView.isSelectable = true
    textView.isScrollEnabled = false
    textView.backgroundColor = .clear
    textView.attributedText = NSAttributedString(string: "")
    textView.textContainerInset = .zero
    textView.textContainer.lineFragmentPadding = 0
    textView.dataDetectorTypes = []
    textView.adjustsFontForContentSizeCategory = false
    textView.linkTextAttributes = [:]
    textView.delegate = self
    // The extended selection's highlight, drawn behind the text.
    highlightLayer.fillColor = UIColor.systemBlue.withAlphaComponent(0.28).cgColor
    layer.insertSublayer(highlightLayer, at: 0)
    addSubview(textView)
  }

  // MARK: Selection across messages (UITextInput geometry only; never the layout manager).
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil { SelectionHostView.registry.add(self) } else { SelectionHostView.registry.remove(self) }
    // A returning row may still draw a selection cleared while it was detached; the host's
    // per-frame refresh draws it again while it is selected.
    if window != nil { setExtendedHighlight(nil) }
  }

  var host: SelectionHostView? {
    var view = superview
    while let current = view {
      if let host = current as? SelectionHostView { return host }
      view = current.superview
    }
    return nil
  }

  // The block's identity and order, when it has one: contentIdentity is "<row id>:<block id>".
  var selectionKey: SelectionKey? {
    guard let rowId = selectionRowId, let row = selectionRowPosition, let block = selectionBlockPosition,
          contentIdentity.hasPrefix(rowId + ":") else { return nil }
    return SelectionKey(rowId: rowId, blockId: String(contentIdentity.dropFirst(rowId.count + 1)), rowPosition: row, blockPosition: block)
  }

  var textLength: Int { ((textView.text ?? "") as NSString).length }

  private func position(_ offset: Int) -> UITextPosition? {
    textView.position(from: textView.beginningOfDocument, offset: max(0, min(offset, textLength)))
  }

  func setExtendedHighlight(_ range: NSRange?) {
    guard let range, range.length > 0, let from = position(range.location), let to = position(NSMaxRange(range)),
          let textRange = textView.textRange(from: from, to: to) else {
      if highlightLayer.path != nil { highlightLayer.path = nil }
      return
    }
    let path = UIBezierPath()
    for rect in textView.selectionRects(for: textRange) where rect.rect.width > 0 && rect.rect.height > 0 {
      path.append(UIBezierPath(rect: textView.convert(rect.rect, to: self)))
    }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    highlightLayer.frame = bounds
    highlightLayer.path = path.cgPath
    CATransaction.commit()
  }

  // The caret at an offset in the host's coordinates, or nil when it lies outside the visible rect.
  func caretRect(at offset: Int, in host: UIView, visible: CGRect) -> CGRect? {
    guard let position = position(offset) else { return nil }
    let caret = textView.caretRect(for: position)
    guard caret.height > 0, !caret.isInfinite, !caret.isNull else { return nil }
    let converted = textView.convert(caret, to: host)
    return visible.intersects(converted) ? converted : nil
  }

  func characterOffset(nearest point: CGPoint, from host: UIView) -> Int? {
    var local = host.convert(point, to: textView)
    local.x = max(0, min(local.x, textView.bounds.width - 1))
    local.y = max(1, min(local.y, textView.bounds.height - 1))
    guard let position = textView.closestPosition(to: local) else { return nil }
    return textView.offset(from: textView.beginningOfDocument, to: position)
  }

  func clearUIKitSelection() {
    applyingContent = true
    textView.selectedRange = NSRange(location: 0, length: 0)
    applyingContent = false
    lastRange = NSRange(location: NSNotFound, length: 0)
    textView.resignFirstResponder()
  }

  // The second start (rule 4): "Select more" first in the system menu of a selection in a transcript block.
  @available(iOS 16.0, *)
  func textView(_ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
    guard let host, selectionKey != nil, range.length > 0 else { return nil }
    return UIMenu(children: [UIAction(title: "Select more") { [weak self, weak host] _ in
      guard let self, let host else { return }
      host.selectMore(from: self)
    }] + suggestedActions)
  }

  func setContentIdentity(_ identity: String) {
    guard contentIdentity != identity else { return }
    contentIdentity = identity
    // A recycled row cannot retain another row's selection, even with equal text.
    applyingContent = true
    textView.selectedRange = NSRange(location: 0, length: 0)
    applyingContent = false
    lastRange = NSRange(location: NSNotFound, length: 0)
    lastMeasurement = .zero
    // The host redraws the highlight for the new identity on its next refresh.
    highlightLayer.path = nil
    setNeedsLayout()
  }

  private func color(_ raw: String) -> UIColor {
    let value = raw.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
    guard let hex = UInt64(value, radix: 16), value.count == 6 || value.count == 8 else { return .label }
    let rgba = value.count == 6 ? (hex << 8) | 255 : hex
    return UIColor(red: CGFloat((rgba >> 24) & 255) / 255,
                   green: CGFloat((rgba >> 16) & 255) / 255,
                   blue: CGFloat((rgba >> 8) & 255) / 255,
                   alpha: CGFloat(rgba & 255) / 255)
  }

  private func font(_ run: MessageTextRun) -> UIFont {
    let size = CGFloat(run.fontSize)
    var resolved: UIFont
    if let family = run.fontFamily, !family.isEmpty {
      // expo-font swizzles this lookup to resolve its JS aliases to PostScript names.
      let names = UIFont.fontNames(forFamilyName: family)
      if let font = (names.first.flatMap { UIFont(name: $0, size: size) } ?? UIFont(name: family, size: size)) {
        resolved = font
      } else {
        // Report a missing font explicitly; native Release proof must reject this event.
        onFontError(["fontFamily": family])
        resolved = UIFont.systemFont(ofSize: size)
      }
    } else { resolved = UIFont.systemFont(ofSize: size) }
    if run.italic, let descriptor = resolved.fontDescriptor.withSymbolicTraits(resolved.fontDescriptor.symbolicTraits.union(.traitItalic)) {
      resolved = UIFont(descriptor: descriptor, size: size)
    }
    return resolved
  }

  func setRuns(_ runs: [MessageTextRun]) {
    let value = NSMutableAttributedString(string: "")
    for run in runs {
      let paragraph = NSMutableParagraphStyle()
      paragraph.minimumLineHeight = CGFloat(run.lineHeight)
      paragraph.maximumLineHeight = CGFloat(run.lineHeight)
      paragraph.alignment = run.alignment == "right" ? .right : run.alignment == "center" ? .center : .left
      // Block spacing and list indents of a prose group; every run of a paragraph carries the same values.
      paragraph.paragraphSpacingBefore = CGFloat(run.spacingBefore)
      paragraph.paragraphSpacing = CGFloat(run.spacingAfter)
      paragraph.firstLineHeadIndent = CGFloat(run.firstLineHeadIndent)
      paragraph.headIndent = CGFloat(run.headIndent)
      if run.tabStop > 0 { paragraph.tabStops = [NSTextTab(textAlignment: .left, location: CGFloat(run.tabStop))] }
      var attributes: [NSAttributedString.Key: Any] = [
        .font: font(run), .foregroundColor: color(run.color), .paragraphStyle: paragraph
      ]
      if let background = run.backgroundColor { attributes[.backgroundColor] = color(background) }
      if run.underline { attributes[.underlineStyle] = NSUnderlineStyle.single.rawValue }
      if let href = run.href { attributes[.link] = href }
      // NSAttributedString computes UTF-16 ranges; no Swift grapheme/JS offset mixing.
      value.append(NSAttributedString(string: run.text, attributes: attributes))
    }
    guard textView.attributedText?.isEqual(to: value) != true else { return }
    let previous = (textView.text ?? "") as NSString
    let next = value.string as NSString
    let selected = textView.selectedRange
    // Keep a selection whose range still holds the same text, so appended text keeps it.
    let keep = selected.location != NSNotFound && NSMaxRange(selected) <= previous.length && NSMaxRange(selected) <= next.length
      && previous.substring(with: selected) == next.substring(with: selected)
    applyingContent = true
    textView.attributedText = value
    textView.selectedRange = keep ? selected : NSRange(location: 0, length: 0)
    applyingContent = false
    lastRange = NSRange(location: NSNotFound, length: 0)
    lastMeasurement = .zero
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    textView.frame = bounds
    guard bounds.width > 0 else { return }
    let measured = textView.sizeThatFits(CGSize(width: bounds.width, height: .greatestFiniteMagnitude))
    let size = CGSize(width: bounds.width, height: ceil(measured.height))
    if size != lastMeasurement {
      lastMeasurement = size
      let natural = textView.attributedText.boundingRect(
        with: CGSize(width: 100_000, height: CGFloat.greatestFiniteMagnitude),
        options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil)
      onContentSize(["width": size.width, "height": size.height,
                     "naturalWidth": max(1, ceil(natural.width)), "contentIdentity": contentIdentity])
    }
  }

  func textViewDidChangeSelection(_ textView: UITextView) {
    guard !applyingContent else { return }
    let range = textView.selectedRange
    guard range.location != NSNotFound, range != lastRange else { return }
    lastRange = range
    // A new UIKit selection clears an extended selection (rule 7).
    if range.length > 0, let host, host.isExtended, !host.isTakingOver { host.clear() }
    onSelectionChange(["start": range.location, "end": NSMaxRange(range), "length": range.length])
  }

  @available(iOS 17.0, *)
  func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
    guard case let .link(url) = textItem.content else { return defaultAction }
    let href = textView.attributedText.attribute(.link, at: textItem.range.location, effectiveRange: nil) as? String ?? url.absoluteString
    return UIAction(title: defaultAction.title, image: defaultAction.image) { [weak self] _ in
      self?.onLinkPress(["href": href])
    }
  }

  func textView(_ textView: UITextView, shouldInteractWith URL: URL, in characterRange: NSRange,
                interaction: UITextItemInteraction) -> Bool {
    if interaction == .invokeDefaultAction {
      let explicitHref = textView.attributedText.attribute(.link, at: characterRange.location, effectiveRange: nil) as? String
      onLinkPress(["href": explicitHref ?? URL.absoluteString])
    }
    return false
  }
}
