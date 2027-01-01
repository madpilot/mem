#if os(iOS)
    import ActivityKit
    import AlarmKit
    import AppIntents
    import MemKit
    import SwiftUI

    /// What AlarmKit keeps with each priority alarm, so its buttons know what to act on.
    struct PriorityAlarmData: AlarmMetadata {
        var alarmId: String
        var taskId: String
    }

    /// Schedules priority alarms through AlarmKit, which sounds them through silent mode and
    /// Focus. Without AlarmKit access they stay time-sensitive notifications.
    @MainActor
    final class PriorityAlarms {
        /// Changes run one at a time, so two reloads can't interleave their cancels and adds.
        private var updating: Task<Void, Never>?
        private var wanted: [ScheduledAlarm]?
        private var askedForAccess = false

        var isAuthorized: Bool { AlarmManager.shared.authorizationState == .authorized }

        /// Asks for AlarmKit access the first time there's a priority alarm to schedule.
        func requestAccessIfNeeded(for alarms: [ScheduledAlarm]) {
            guard !askedForAccess, AlarmManager.shared.authorizationState == .notDetermined,
                alarms.contains(where: \.isPriority)
            else { return }
            askedForAccess = true
            Task { await Self.requestAccess() }
        }

        /// Makes AlarmKit hold exactly `alarms`. Past AlarmKit's own limit, the latest wait until
        /// earlier ones have gone off and a reload makes room.
        func schedule(_ alarms: [ScheduledAlarm]) {
            // Every reload asks, and most change nothing.
            guard alarms != wanted else { return }
            wanted = alarms
            let previous = updating
            updating = Task {
                await previous?.value
                await Self.apply(alarms)
            }
        }

        // AlarmManager isn't Sendable, so it's only ever touched away from the main actor.
        private nonisolated static func requestAccess() async {
            _ = try? await AlarmManager.shared.requestAuthorization()
        }

        private nonisolated static func apply(_ alarms: [ScheduledAlarm]) async {
            let manager = AlarmManager.shared
            let scheduled = Set(((try? manager.alarms) ?? []).map(\.id))
            let plan = AlarmKitPlan(scheduled: scheduled, wanted: alarms)
            for id in plan.cancel {
                try? manager.cancel(id: id)
            }
            for alarm in plan.add {
                do {
                    _ = try await manager.schedule(
                        id: alarm.alarmKitId, configuration: Self.configuration(for: alarm))
                } catch AlarmManager.AlarmError.maximumLimitReached {
                    return
                } catch {
                    continue
                }
            }
        }

        private nonisolated static func configuration(for alarm: ScheduledAlarm)
            -> AlarmManager.AlarmConfiguration<PriorityAlarmData>
        {
            let snooze = AlarmButton(
                text: "Snooze", textColor: .white, systemImageName: "zzz")
            let alert: AlarmPresentation.Alert
            if #available(iOS 26.1, *) {
                alert = AlarmPresentation.Alert(
                    title: "\(alarm.task.title)", secondaryButton: snooze,
                    secondaryButtonBehavior: .custom)
            } else {
                alert = AlarmPresentation.Alert(
                    title: "\(alarm.task.title)",
                    stopButton: AlarmButton(
                        text: "Stop", textColor: .white, systemImageName: "stop.fill"),
                    secondaryButton: snooze, secondaryButtonBehavior: .custom)
            }
            let presentation = AlarmPresentation(alert: alert)
            return .alarm(
                schedule: .fixed(alarm.fireDate),
                attributes: AlarmAttributes(
                    presentation: presentation,
                    metadata: PriorityAlarmData(alarmId: alarm.alarmId, taskId: alarm.task.id),
                    tintColor: Theme.accent),
                secondaryIntent: SnoozePriorityAlarmIntent(alarmId: alarm.alarmId))
        }
    }

    /// The Snooze button on a priority alarm. The snooze syncs, so every device moves the alarm.
    struct SnoozePriorityAlarmIntent: LiveActivityIntent {
        static let title: LocalizedStringResource = "Snooze Priority Alarm"
        static let isDiscoverable = false

        @Parameter(title: "Alarm ID")
        var alarmId: String

        @Dependency private var model: AppModel

        init() {}

        init(alarmId: String) {
            self.alarmId = alarmId
        }

        func perform() async throws -> some IntentResult {
            let id = alarmId
            await model.whileAwake {
                model.snooze(
                    alarmId: id,
                    until: SnoozeOption.fifteenMinutes.until(now: Date(), timeZone: .current))
                await model.sync()
            }
            return .result()
        }
    }
#endif
