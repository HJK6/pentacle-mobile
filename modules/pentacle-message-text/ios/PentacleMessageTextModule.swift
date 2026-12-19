import Foundation
import ExpoModulesCore

struct MessageTextRun: Record {
  @Field var text: String = ""
  @Field var fontFamily: String? = nil
  @Field var fontSize: Double = 14.5
  @Field var lineHeight: Double = 22
  @Field var color: String = "#ffffff"
  @Field var backgroundColor: String? = nil
  @Field var italic: Bool = false
  @Field var underline: Bool = false
  @Field var href: String? = nil
  @Field var alignment: String = "left"
  @Field var spacingBefore: Double = 0
  @Field var spacingAfter: Double = 0
  @Field var firstLineHeadIndent: Double = 0
  @Field var headIndent: Double = 0
  @Field var tabStop: Double = 0
}

public class PentacleMessageTextModule: Module {
  @objc private func timeZoneChanged(_ notification: Notification) {
    sendEvent("onTimeZoneChange")
  }

  public func definition() -> ModuleDefinition {
    Name("PentacleMessageText")
    Events("onTimeZoneChange")
    OnStartObserving("onTimeZoneChange") {
      NotificationCenter.default.addObserver(self, selector: #selector(self.timeZoneChanged(_:)),
                                             name: .NSSystemTimeZoneDidChange, object: nil)
    }
    OnStopObserving("onTimeZoneChange") {
      NotificationCenter.default.removeObserver(self, name: .NSSystemTimeZoneDidChange, object: nil)
    }
    View(MessageTextView.self) {
      Events("onContentSize", "onLinkPress", "onSelectionChange", "onFontError")
      Prop("runs") { (view: MessageTextView, runs: [MessageTextRun]) in view.setRuns(runs) }
      Prop("contentIdentity") { (view: MessageTextView, identity: String) in view.setContentIdentity(identity) }
      Prop("textIdentifier") { (view: MessageTextView, value: String) in view.textView.accessibilityIdentifier = value }
      Prop("selectionRowId") { (view: MessageTextView, value: String?) in view.selectionRowId = value }
      Prop("selectionRowPosition") { (view: MessageTextView, value: Int?) in view.selectionRowPosition = value }
      Prop("selectionBlockPosition") { (view: MessageTextView, value: Int?) in view.selectionBlockPosition = value }
    }
    View(SelectionHostView.self) {
      Events("onExtendedSelection", "onExtendedSelectionCopy")
      Prop("clearRequest") { (view: SelectionHostView, value: Int) in view.setClearRequest(value) }
    }
  }
}
