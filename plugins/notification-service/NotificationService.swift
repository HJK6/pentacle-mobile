import JavaScriptCore
import UserNotifications

// Shows UTC times in a push's title and body in the phone's own zone, at the moment the
// notification arrives, with the same converter the chat view uses. `utcProse.js` is built
// from the vendored chat-core `utcProse.ts` at prebuild (plugins/withNotificationServiceExtension.js).
// Any failure delivers the push exactly as sent.
class NotificationService: UNNotificationServiceExtension {
  private var contentHandler: ((UNNotificationContent) -> Void)?
  private var original: UNNotificationContent?

  override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
    self.contentHandler = contentHandler
    original = request.content
    guard let content = request.content.mutableCopy() as? UNMutableNotificationContent,
          let localize = NotificationService.localizer() else {
      contentHandler(request.content)
      return
    }
    // The push is sent as it is written, so its arrival stands in for the message time.
    let sentAt = ISO8601DateFormatter().string(from: Date())
    content.title = localize(content.title, sentAt)
    content.subtitle = localize(content.subtitle, sentAt)
    content.body = localize(content.body, sentAt)
    contentHandler(content)
  }

  override func serviceExtensionTimeWillExpire() {
    if let contentHandler = contentHandler, let original = original {
      contentHandler(original)
    }
  }

  private static func localizer() -> ((String, String) -> String)? {
    guard let url = Bundle.main.url(forResource: "utcProse", withExtension: "js"),
          let source = try? String(contentsOf: url, encoding: .utf8),
          let context = JSContext() else { return nil }
    context.exceptionHandler = { _, _ in }
    context.evaluateScript(source)
    guard let convert = context.objectForKeyedSubscript("PentacleUtcProse")?.objectForKeyedSubscript("localizeUtcInText"),
          !convert.isUndefined else { return nil }
    return { text, sentAt in
      guard !text.isEmpty, let out = convert.call(withArguments: [text, sentAt]), out.isString,
            let converted = out.toString() else { return text }
      return converted
    }
  }
}
