import SwiftUI
import WidgetKit

@main
struct MemWidgetBundle: WidgetBundle {
    var body: some Widget {
        TodayWidget()
        #if os(iOS)
            TodayLockScreenWidget()
            QuickAddLockScreenWidget()
        #endif
    }
}
