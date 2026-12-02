import SwiftUI

struct TransportDetailContainer: View {
    let journey: JourneySegment

    @Environment(WaytraceStore.self) private var store
    @State private var showEditSheet: Bool = false

    private var activeJourney: JourneySegment {
        let date = store.ownerDate(for: journey.id)
        if let day = store.days.first(where: { $0.date == date }),
           let updated = day.journeys.first(where: { $0.id == journey.id }) {
            return updated
        }
        return journey
    }

    var body: some View {
        Group {
            if (activeJourney.mode == .bus && activeJourney.bus == nil)
                || (activeJourney.mode == .train && activeJourney.train == nil)
                || (activeJourney.mode == .flight && activeJourney.flight == nil) {
                VStack(spacing: 16) {
                    Text("운행편 미확인").font(.title2.bold())
                    Text("\(activeJourney.originName) → \(activeJourney.destinationName)")
                    if activeJourney.mode == .bus { JourneyLookupButton(journey: activeJourney, title: "TAGO 노선·정류소 조회") }
                    Button("타임라인으로 돌아가기") { store.closeDetail() }
                }
            } else {
                detail
            }
        }
        .sheet(isPresented: $showEditSheet) {
            TransportEditSheet(journey: activeJourney) { updated in
                let date = store.ownerDate(for: updated.id)
                store.updateJourney(date: date, updated: updated)
                store.showToast("운행편 정보가 수정되었습니다.")
            }
        }
    }

    @ViewBuilder
    private var detail: some View {
        switch activeJourney.mode {
        case .flight:
            FlightDetailView(
                journey: activeJourney,
                onBack: { store.closeDetail() },
                onEdit: { showEditSheet = true }
            )
        case .train:
            TrainDetailView(
                journey: activeJourney,
                onBack: { store.closeDetail() },
                onEdit: { showEditSheet = true }
            )
        case .bus:
            BusDetailView(
                journey: activeJourney,
                onBack: { store.closeDetail() },
                onEdit: { showEditSheet = true }
            )
        default:
            EmptyView()
        }
    }
}
