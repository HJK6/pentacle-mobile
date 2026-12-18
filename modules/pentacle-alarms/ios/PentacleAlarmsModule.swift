import AlarmKit
import ExpoModulesCore
import Foundation
import SwiftUI

public final class PentacleAlarmsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PentacleAlarms")

    AsyncFunction("list") { () throws -> [String: Any] in
      guard #available(iOS 26.0, *) else { return ["status": "unsupported"] }
      let manager = AlarmManager.shared
      switch manager.authorizationState {
      case .denied: return ["status": "denied"]
      case .notDetermined: return ["status": "new"]
      case .authorized:
        let alarms = try manager.alarms.map { alarm in
          ["id": alarm.id.uuidString, "label": describe(alarm)]
        }
        return ["status": "ready", "alarms": alarms]
      @unknown default: throw AlarmError.unavailable
      }
    }

    AsyncFunction("setAlarm") { (mode: String, value: Int) async throws -> String? in
      guard #available(iOS 26.0, *) else { throw AlarmError.unavailable }
      let manager = AlarmManager.shared
      if manager.authorizationState == .notDetermined {
        _ = try await manager.requestAuthorization()
      }
      guard manager.authorizationState == .authorized else { return nil }
      let schedule: Alarm.Schedule
      switch mode {
      case "nap" where (1...720).contains(value):
        schedule = .fixed(Date().addingTimeInterval(Double(value) * 60))
      case "once", "daily":
        guard (0..<1440).contains(value) else { throw AlarmError.invalid }
        let time = Alarm.Schedule.Relative.Time(hour: value / 60, minute: value % 60)
        let days: [Locale.Weekday] = [.monday, .tuesday, .wednesday, .thursday, .friday, .saturday, .sunday]
        schedule = .relative(.init(time: time, repeats: mode == "daily" ? .weekly(days) : .never))
      default: throw AlarmError.invalid
      }

      if let existing = try manager.alarms.first(where: { $0.schedule == schedule && $0.state == .scheduled }) {
        return describe(existing)
      }
      let title: LocalizedStringResource = mode == "nap" ? "Nap finished" : "Wake up"
      let alert: AlarmPresentation.Alert
      if #available(iOS 26.1, *) {
        alert = .init(title: title)
      } else {
        alert = .init(title: title, stopButton: .init(text: "Stop", textColor: .white, systemImageName: "stop.fill"))
      }
      let attributes = AlarmAttributes<WakeMetadata>(presentation: .init(alert: alert), tintColor: .green)
      let alarm = try await manager.schedule(id: UUID(), configuration: .alarm(schedule: schedule, attributes: attributes))
      guard alarm.state == .scheduled else { throw AlarmError.unavailable }
      return describe(alarm)
    }

    AsyncFunction("cancel") { (id: String) throws in
      guard #available(iOS 26.0, *), let uuid = UUID(uuidString: id) else { throw AlarmError.invalid }
      try AlarmManager.shared.cancel(id: uuid)
    }
  }
}

private enum AlarmError: Error { case unavailable, invalid }

@available(iOS 26.0, *)
private struct WakeMetadata: AlarmMetadata {}

@available(iOS 26.0, *)
private func describe(_ alarm: Alarm) -> String {
  switch alarm.schedule {
  case .fixed(let date):
    return "Nap · " + date.formatted(date: .abbreviated, time: .standard)
  case .relative(let rule):
    let clock = String(format: "%02d:%02d", rule.time.hour, rule.time.minute)
    return rule.repeats == .never ? "Once · " + clock : "Daily · " + clock
  default:
    return "Alarm"
  }
}
