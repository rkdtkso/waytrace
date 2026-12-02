import SwiftUI

struct APISettingsView: View {
    @Environment(WaytraceStore.self) private var store

    @State private var dataGoKrKey: String = ""
    @State private var openSkyClientId: String = ""
    @State private var openSkyClientSecret: String = ""

    @State private var testingTagoRoute: Bool = false
    @State private var tagoRouteResult: APITestOutcome? = nil

    @State private var testingTagoStop: Bool = false
    @State private var tagoStopResult: APITestOutcome? = nil

    @State private var testingKorail: Bool = false
    @State private var korailResult: APITestOutcome? = nil

    @State private var testingOpenSky: Bool = false
    @State private var openSkyResult: APITestOutcome? = nil

    var body: some View {
        List {
            Section {
                SecureField("일반 인증키 (Decoding 또는 Encoding)", text: $dataGoKrKey)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()

                HStack {
                    Button("키 저장") {
                        KeychainHelper.save(.dataGoKrKey, value: dataGoKrKey)
                        store.notifyAPIKeysUpdated()
                        store.showToast("공공데이터포털 키가 iPhone Keychain에 저장되었습니다.")
                    }
                    .font(.subheadline.weight(.semibold))

                    Spacer()

                    if !dataGoKrKey.isEmpty {
                        Button("삭제", role: .destructive) {
                            dataGoKrKey = ""
                            KeychainHelper.delete(.dataGoKrKey)
                            tagoRouteResult = nil
                            tagoStopResult = nil
                            korailResult = nil
                            store.notifyAPIKeysUpdated()
                        }
                        .font(.subheadline)
                    }
                }

                testButtonRow(
                    title: "TAGO 버스노선정보 연결 테스트",
                    isLoading: testingTagoRoute,
                    outcome: tagoRouteResult
                ) {
                    Task {
                        testingTagoRoute = true
                        KeychainHelper.save(.dataGoKrKey, value: dataGoKrKey)
                        store.notifyAPIKeysUpdated()
                        tagoRouteResult = await TagoTransitService.testBusRouteAPI(serviceKey: dataGoKrKey)
                        testingTagoRoute = false
                    }
                }
                .disabled(dataGoKrKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || testingTagoRoute)

                testButtonRow(
                    title: "TAGO 버스정류소정보 연결 테스트",
                    isLoading: testingTagoStop,
                    outcome: tagoStopResult
                ) {
                    Task {
                        testingTagoStop = true
                        KeychainHelper.save(.dataGoKrKey, value: dataGoKrKey)
                        store.notifyAPIKeysUpdated()
                        tagoStopResult = await TagoTransitService.testBusStopAPI(serviceKey: dataGoKrKey)
                        testingTagoStop = false
                    }
                }
                .disabled(dataGoKrKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || testingTagoStop)

                testButtonRow(
                    title: "코레일 열차운행정보 연결 테스트",
                    isLoading: testingKorail,
                    outcome: korailResult
                ) {
                    Task {
                        testingKorail = true
                        KeychainHelper.save(.dataGoKrKey, value: dataGoKrKey)
                        store.notifyAPIKeysUpdated()
                        korailResult = await TagoTransitService.testKorailAPI(serviceKey: dataGoKrKey)
                        testingKorail = false
                    }
                }
                .disabled(dataGoKrKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || testingKorail)
            } header: {
                Text("공공데이터포털 (TAGO 버스 · 코레일 열차)")
            } footer: {
                Text("인증키는 기기 내부 Apple Keychain에만 암호화 저장되며 외부나 GitHub로 전송되지 않습니다.")
            }

            Section {
                TextField("OpenSky Client ID", text: $openSkyClientId)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()

                SecureField("Client Secret", text: $openSkyClientSecret)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()

                HStack {
                    Button("OpenSky 키 저장") {
                        KeychainHelper.save(.openSkyClientId, value: openSkyClientId)
                        KeychainHelper.save(.openSkyClientSecret, value: openSkyClientSecret)
                        store.notifyAPIKeysUpdated()
                        store.showToast("OpenSky OAuth2 키가 Keychain에 저장되었습니다.")
                    }
                    .font(.subheadline.weight(.semibold))

                    Spacer()

                    if !openSkyClientId.isEmpty || !openSkyClientSecret.isEmpty {
                        Button("삭제", role: .destructive) {
                            openSkyClientId = ""
                            openSkyClientSecret = ""
                            KeychainHelper.delete(.openSkyClientId)
                            KeychainHelper.delete(.openSkyClientSecret)
                            openSkyResult = nil
                            store.notifyAPIKeysUpdated()
                        }
                        .font(.subheadline)
                    }
                }

                testButtonRow(
                    title: "OpenSky OAuth2 연결 테스트",
                    isLoading: testingOpenSky,
                    outcome: openSkyResult
                ) {
                    Task {
                        testingOpenSky = true
                        KeychainHelper.save(.openSkyClientId, value: openSkyClientId)
                        KeychainHelper.save(.openSkyClientSecret, value: openSkyClientSecret)
                        store.notifyAPIKeysUpdated()
                        openSkyResult = await OpenSkyFlightService.testConnection(
                            clientId: openSkyClientId,
                            clientSecret: openSkyClientSecret
                        )
                        testingOpenSky = false
                    }
                }
                .disabled(
                    openSkyClientId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                    openSkyClientSecret.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                    testingOpenSky
                )
            } header: {
                Text("OpenSky Network (항공편 OAuth2)")
            } footer: {
                Text("무료 계정은 실시간 및 직전 1시간 이내 운항 중인 항공편의 콜사인·실항적을 조회할 수 있습니다.")
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("API 키 관리")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            dataGoKrKey = KeychainHelper.load(.dataGoKrKey)
            openSkyClientId = KeychainHelper.load(.openSkyClientId)
            openSkyClientSecret = KeychainHelper.load(.openSkyClientSecret)
        }
    }

    @ViewBuilder
    private func testButtonRow(
        title: String,
        isLoading: Bool,
        outcome: APITestOutcome?,
        action: @escaping () -> Void
    ) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Button(action: action) {
                HStack {
                    Text(title)
                    Spacer()
                    if isLoading {
                        ProgressView()
                    } else {
                        Image(systemName: "play.circle.fill")
                    }
                }
            }
            if let outcome {
                HStack(spacing: 6) {
                    Image(systemName: outcome.success ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                        .foregroundStyle(outcome.success ? WaytraceTheme.emerald : WaytraceTheme.amber)
                    Text(outcome.summary)
                        .font(.caption)
                        .foregroundStyle(outcome.success ? Color.secondary : Color.red)
                }
            }
        }
        .padding(.vertical, 2)
    }
}
