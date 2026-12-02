import SwiftUI
import UniformTypeIdentifiers

struct GoogleTimelineImporterView: View {
    @Environment(WaytraceStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    enum Stage {
        case select
        case analyzing
        case result
    }

    @State private var stage: Stage = .select
    @State private var showFileImporter: Bool = false
    @State private var fileError: String?
    @State private var analysisResult: ImportAnalysisResult? = nil

    var body: some View {
        NavigationStack {
            ScrollView(.vertical, showsIndicators: false) {
                VStack(spacing: 16) {
                    switch stage {
                    case .select:
                        selectStageView
                    case .analyzing:
                        analyzingStageView
                    case .result:
                        if let res = analysisResult {
                            resultStageView(res)
                        }
                    }
                }
                .padding(16)
            }
            .background(GlowBackground())
            .navigationTitle("Google Timeline 가져오기")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("닫기") { dismiss() }
                }
            }
            .fileImporter(
                isPresented: $showFileImporter,
                // Files providers can label JSON exports as plain text or generic data.
                // GoogleTimelineParser validates the selected document itself.
                allowedContentTypes: [.data]
            ) { result in
                switch result {
                case .success(let url):
                    store.openTimelineFile(url)
                case .failure(let error):
                    if (error as NSError).code != NSUserCancelledError { fileError = error.localizedDescription }
                }
            }
            .task(id: store.timelineFile?.id) {
                guard let request = store.timelineFile else { return }
                fileError = nil
                analysisResult = nil
                stage = .analyzing
                let reader = Task.detached(priority: .userInitiated) {
                    try GoogleTimelineParser.readFile(request.url)
                }
                do {
                    let result = try await withTaskCancellationHandler {
                        try await reader.value
                    } onCancel: { reader.cancel() }
                    guard !Task.isCancelled, store.timelineFile?.id == request.id else { return }
                    analysisResult = result
                    stage = .result
                } catch {
                    guard !Task.isCancelled, store.timelineFile?.id == request.id else { return }
                    stage = .select
                    fileError = "\(request.url.lastPathComponent) · \(error.localizedDescription)"
                }
            }
        }
    }

    private var selectStageView: some View {
        let accent = WaytraceTheme.accent(for: colorScheme)

        return VStack(alignment: .leading, spacing: 28) {
            VStack(alignment: .leading, spacing: 8) {
                Text("내보낸 타임라인 파일 선택")
                    .font(.title2.weight(.bold))
                Text("iPhone Google 지도 앱이나 Google Takeout에서 내보낸 JSON 파일을 고르면 방문 장소와 교통편을 복원합니다.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }

            if let fileError {
                Label(fileError, systemImage: "exclamationmark.triangle")
                    .font(.subheadline)
                    .foregroundStyle(.red)
            }

            VStack(spacing: 10) {
                Button {
                    showFileImporter = true
                } label: {
                    Label("파일 앱에서 JSON 선택", systemImage: "folder")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity)
                        .frame(height: 50)
                        .background(accent, in: Capsule())
                }
                .buttonStyle(.plain)

                Button {
                    fileError = nil
                    analysisResult = GoogleTimelineParser.analyzeDemo()
                    stage = .result
                } label: {
                    Text("시연 데이터로 미리 보기")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(accent)
                        .frame(maxWidth: .infinity)
                        .frame(height: 50)
                        .background(accent.opacity(0.12), in: Capsule())
                }
                .buttonStyle(.plain)
            }

            VStack(alignment: .leading, spacing: 0) {
                SectionHeader(title: "지원 파일 형식")
                    .padding(.bottom, 6)
                formatRow(title: "iOS 기기 내보내기 (Timeline.json)", desc: "Google 지도 › 설정 › 개인 콘텐츠 › 타임라인 데이터 내보내기")
                formatRow(title: "Google Takeout (Records.json)", desc: "원시 GPS 좌표를 UTC 날짜별 경로로 가져옵니다.")
                formatRow(title: "Semantic Location History", desc: "월별 방문 장소 및 대중교통 세그먼트 자동 매칭", showsDivider: false)
            }
            .waytraceCard()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 4)
        .padding(.top, 8)
    }

    private func formatRow(title: String, desc: String, showsDivider: Bool = true) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                Text(desc)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .padding(.vertical, 12)
            if showsDivider {
                Divider()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var analyzingStageView: some View {
        VStack(spacing: 12) {
            ProgressView("파일 읽는 중…")
            if let url = store.timelineFile?.url {
                Text(url.lastPathComponent).font(.caption).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(18)
        .cardSurface(radius: 26)
    }

    private func resultStageView(_ res: ImportAnalysisResult) -> some View {
        VStack(spacing: 14) {
            if res.usedDemoFallback {
                Label("시연 데이터 미리 보기", systemImage: "exclamationmark.triangle.fill")
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(WaytraceTheme.amber)
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(WaytraceTheme.amber.opacity(0.13), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            }

            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 10) {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.title2)
                        .foregroundStyle(WaytraceTheme.emerald)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("분석이 완료되었습니다").font(.callout.weight(.bold))
                        Text("전체 기록 기간: \(res.periodLabel) · \(res.fileName)")
                            .font(.figure(.caption, weight: .regular))
                            .foregroundStyle(.secondary)
                    }
                }

                HStack(spacing: 10) {
                    counterTile(label: "복원된 이동 기록", value: "\(res.discoveredSegments.formatted())건")
                    counterTile(label: "식별이 필요한 기록", value: "\(res.needsReviewCount.formatted())건", valueColor: WaytraceTheme.amber)
                }

                VStack(spacing: 8) {
                    modeSummaryRow(mode: .bus, label: "버스로 추정된 구간", count: res.busEstimatedCount)
                    modeSummaryRow(mode: .train, label: "열차로 추정된 구간", count: res.trainEstimatedCount)
                    modeSummaryRow(mode: .flight, label: "항공편으로 추정된 구간", count: res.flightEstimatedCount)
                }
            }
            .padding(16)
            .cardSurface(radius: 26)

            if let firstDay = res.parsedDays.first {
                VStack(alignment: .leading, spacing: 6) {
                    Text("타임라인에 추가될 신규 이동일 미리보기")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(WaytraceTheme.accent(for: colorScheme))
                    Text("\(GeoUtils.formatDateKorean(firstDay.date)) · \(firstDay.title)")
                        .font(.subheadline.weight(.bold))
                    Text("\(firstDay.summaryRoute) (\(GeoUtils.formatDistance(firstDay.totalDistanceKm, unit: store.settings.distanceUnit)))")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .cardSurface(radius: 26)
            }

            if let fileError { Text(fileError).font(.footnote).foregroundStyle(.red) }

            Button {
                guard store.mergeImportedDays(res.parsedDays, enrich: !res.usedDemoFallback) else {
                    fileError = "기록을 저장할 수 없습니다. 기기 저장 공간을 확인한 뒤 다시 시도해 주세요."
                    return
                }
                if let first = res.parsedDays.first { store.navigateToDayOnTimeline(first.date) }
                dismiss()
            } label: {
                Text("기존 타임라인에 병합")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(.white)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 14)
                    .background(WaytraceTheme.accent(for: colorScheme), in: RoundedRectangle(cornerRadius: 15, style: .continuous))
            }
            .buttonStyle(.plain)
        }
    }

    private func counterTile(label: String, value: String, valueColor: Color = .primary) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text(value).font(.figure(.body, weight: .bold)).foregroundStyle(valueColor)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(WaytraceTheme.secondaryBackground(for: colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private func modeSummaryRow(mode: TransportMode, label: String, count: Int) -> some View {
        HStack {
            Label(label, systemImage: mode.sfSymbol)
                .font(.footnote.weight(.medium))
                .foregroundStyle(WaytraceTheme.modeColor(mode, scheme: colorScheme))
            Spacer()
            Text("\(count)건")
                .font(.figure(.subheadline, weight: .bold))
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(WaytraceTheme.secondaryBackground(for: colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}
