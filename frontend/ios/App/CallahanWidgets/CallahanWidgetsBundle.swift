import SwiftUI
import WidgetKit

@main
struct CallahanWidgetsBundle: WidgetBundle {
    var body: some Widget {
        RestActivityWidget()
        TrainingStatusWidget()
        WeekWidget()
        QuotesWidget()
        OverviewWidget()
        TonightWidget()
    }
}
