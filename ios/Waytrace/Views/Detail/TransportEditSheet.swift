import SwiftUI

struct TransportEditSheet: View {
    let journey: JourneySegment
    let onSave: (JourneySegment) -> Void

    @Environment(\.dismiss) private var dismiss

    @State private var busRoute: String = ""
    @State private var busType: String = "급행"
    @State private var vehiclePlate: String = ""

    @State private var trainType: TrainType = .ktxSancheon
    @State private var trainNumber: String = ""
    @State private var rollingStockModel: String = ""
    @State private var rollingConfirmed: Bool = false

    @State private var airlineName: String = ""
    @State private var flightNumber: String = ""
    @State private var aircraftModel: String = ""
    @State private var aircraftConfirmed: Bool = false

    var body: some View {
        NavigationStack {
            Form {
                if journey.mode == .bus, let bus = journey.bus {
                    Section("GPS 기반 후보 노선") {
                        ForEach(bus.candidateRoutes) { cand in
                            Button {
                                busRoute = cand.routeNumber
                                busType = cand.busType
                            } label: {
                                HStack {
                                    VStack(alignment: .leading, spacing: 3) {
                                        HStack(spacing: 6) {
                                            Text("\(cand.routeNumber)번")
                                                .font(.headline.monospacedDigit())
                                            Text(cand.busType)
                                                .font(.caption)
                                                .foregroundStyle(.secondary)
                                            Text("일치 \(cand.matchScore)%")
                                                .font(.caption.weight(.semibold).monospacedDigit())
                                                .foregroundStyle(.blue)
                                        }
                                        Text(cand.description)
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    if busRoute == cand.routeNumber {
                                        Image(systemName: "checkmark")
                                            .foregroundStyle(.blue)
                                    }
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    Section("직접 입력") {
                        TextField("노선번호", text: $busRoute)
                        TextField("차량번호 (선택)", text: $vehiclePlate)
                    }
                } else if journey.mode == .train {
                    Section("열차 정보") {
                        Picker("열차 종류", selection: $trainType) {
                            ForEach(TrainType.allCases) { t in
                                Text(t.rawValue).tag(t)
                            }
                        }
                        TextField("열차번호", text: $trainNumber)
                        TextField("차량 편성명", text: $rollingStockModel)
                        Toggle("실제 차량 종류 확인됨", isOn: $rollingConfirmed)
                    }
                } else if journey.mode == .flight {
                    Section("항공편 정보") {
                        TextField("항공사", text: $airlineName)
                        TextField("항공편명", text: $flightNumber)
                        TextField("항공기 기종", text: $aircraftModel)
                        Toggle("실제 기체 정보 확인됨", isOn: $aircraftConfirmed)
                    }
                }
            }
            .navigationTitle("운행편 수정")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("취소") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("저장") {
                        saveChanges()
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
            .onAppear {
                if let bus = journey.bus {
                    busRoute = bus.routeNumber
                    busType = bus.busType
                    vehiclePlate = bus.vehiclePlate ?? ""
                } else if let train = journey.train {
                    trainType = train.trainType
                    trainNumber = train.trainNumber
                    rollingStockModel = train.rollingStockModel ?? ""
                    rollingConfirmed = train.rollingStockConfirmed
                } else if let flight = journey.flight {
                    airlineName = flight.airlineName
                    flightNumber = flight.flightNumber
                    aircraftModel = flight.aircraftModel
                    aircraftConfirmed = flight.aircraftConfirmed
                }
            }
        }
    }

    private func saveChanges() {
        var updated = journey
        updated.confidence = .confirmed
        updated.userCorrected = true

        if var bus = updated.bus {
            let trimmedRoute = busRoute.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmedRoute.isEmpty { bus.routeNumber = trimmedRoute }
            bus.busType = busType
            let trimmedPlate = vehiclePlate.trimmingCharacters(in: .whitespacesAndNewlines)
            bus.vehiclePlate = trimmedPlate.isEmpty ? nil : trimmedPlate
            updated.bus = bus
        } else if var train = updated.train {
            train.trainType = trainType
            let trimmedNo = trainNumber.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmedNo.isEmpty { train.trainNumber = trimmedNo }
            let trimmedModel = rollingStockModel.trimmingCharacters(in: .whitespacesAndNewlines)
            train.rollingStockModel = trimmedModel.isEmpty ? nil : trimmedModel
            train.rollingStockConfirmed = rollingConfirmed
            updated.train = train
        } else if var flight = updated.flight {
            let trimmedAirline = airlineName.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmedAirline.isEmpty { flight.airlineName = trimmedAirline }
            let trimmedFlight = flightNumber.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmedFlight.isEmpty { flight.flightNumber = trimmedFlight }
            let trimmedModel = aircraftModel.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmedModel.isEmpty { flight.aircraftModel = trimmedModel }
            flight.aircraftConfirmed = aircraftConfirmed
            updated.flight = flight
        }

        onSave(updated)
    }
}
