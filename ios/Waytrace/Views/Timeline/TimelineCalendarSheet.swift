import SwiftUI

struct TimelineCalendarSheet: View {
    let days: [DayTimeline]
    let selectedDate: String
    let onSelectDate: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    @State private var visibleMonthStart: Date

    private static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = Locale(identifier: "ko_KR")
        calendar.firstWeekday = 1
        return calendar
    }()

    private static let dateKeyFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()

    private static let monthTitleFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = TimelineCalendarSheet.calendar
        formatter.locale = Locale(identifier: "ko_KR")
        formatter.dateFormat = "yyyy년 M월"
        return formatter
    }()

    private let weekdaySymbols = ["일", "월", "화", "수", "목", "금", "토"]
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 6), count: 7)

    init(days: [DayTimeline], selectedDate: String, onSelectDate: @escaping (String) -> Void) {
        self.days = days
        self.selectedDate = selectedDate
        self.onSelectDate = onSelectDate

        let anchorDate = Self.dateKeyFormatter.date(from: selectedDate) ?? Date()
        let components = Self.calendar.dateComponents([.year, .month], from: anchorDate)
        _visibleMonthStart = State(initialValue: Self.calendar.date(from: components) ?? anchorDate)
    }

    private var dayCells: [Date?] {
        let calendar = Self.calendar
        let dayRange = calendar.range(of: .day, in: .month, for: visibleMonthStart) ?? 1..<31
        let leadingBlanks = calendar.component(.weekday, from: visibleMonthStart) - calendar.firstWeekday

        var cells: [Date?] = Array(repeating: nil, count: max(0, leadingBlanks))
        for dayNumber in dayRange {
            cells.append(calendar.date(byAdding: .day, value: dayNumber - 1, to: visibleMonthStart))
        }
        return cells
    }

    var body: some View {
        let recordsByDate = Dictionary(days.map { ($0.date, $0) }, uniquingKeysWith: { first, _ in first })
        let longestDistance = max(1.0, days.map(\.totalDistanceKm).max() ?? 1.0)

        NavigationStack {
            VStack(spacing: 18) {
                monthHeader

                LazyVGrid(columns: columns, spacing: 8) {
                    ForEach(weekdaySymbols, id: \.self) { symbol in
                        Text(symbol)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity)
                    }

                    ForEach(Array(dayCells.enumerated()), id: \.offset) { _, cellDate in
                        if let cellDate {
                            dayCell(
                                date: cellDate,
                                recordsByDate: recordsByDate,
                                longestDistance: longestDistance
                            )
                        } else {
                            Color.clear.frame(height: 52)
                        }
                    }
                }

                Spacer(minLength: 0)
            }
            .padding(.horizontal, 20)
            .padding(.top, 8)
            .navigationTitle("날짜 선택")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("닫기") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationBackground { GlowBackground() }
    }

    private var monthHeader: some View {
        HStack {
            Text(Self.monthTitleFormatter.string(from: visibleMonthStart))
                .font(.title2.weight(.bold))
            Spacer()
            Button {
                shiftMonth(by: -1)
            } label: {
                Image(systemName: "chevron.left")
                    .font(.headline)
                    .frame(width: 40, height: 40)
            }
            .accessibilityLabel("이전 달")
            Button {
                shiftMonth(by: 1)
            } label: {
                Image(systemName: "chevron.right")
                    .font(.headline)
                    .frame(width: 40, height: 40)
            }
            .accessibilityLabel("다음 달")
        }
        .foregroundStyle(.primary)
    }

    private func dayCell(date: Date, recordsByDate: [String: DayTimeline], longestDistance: Double) -> some View {
        let dateKey = Self.dateKeyFormatter.string(from: date)
        let dayNumber = Self.calendar.component(.day, from: date)
        let record = recordsByDate[dateKey]
        let isSelected = selectedDate == dateKey
        let modes = record.map { Array(Set($0.journeys.map(\.mode)).sorted { $0.rawValue < $1.rawValue }.prefix(3)) } ?? []
        let accent = WaytraceTheme.accent(for: colorScheme)
        let intensity = record.map { 0.10 + 0.22 * ($0.totalDistanceKm / longestDistance) } ?? 0

        return Button {
            if record != nil {
                onSelectDate(dateKey)
                dismiss()
            }
        } label: {
            VStack(spacing: 4) {
                Text("\(dayNumber)")
                    .font(.figure(.body))
                HStack(spacing: 3) {
                    ForEach(modes, id: \.self) { mode in
                        Circle()
                            .fill(isSelected ? Color.white : WaytraceTheme.modeColor(mode, scheme: colorScheme))
                            .frame(width: 5, height: 5)
                    }
                }
                .frame(height: 6)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 52)
            .background(
                isSelected ? accent : accent.opacity(intensity),
                in: Circle()
            )
            .foregroundStyle(isSelected ? Color.white : (record != nil ? Color.primary : Color.secondary.opacity(0.45)))
        }
        .buttonStyle(.plain)
        .disabled(record == nil)
        .accessibilityLabel(record.map { "\(GeoUtils.formatDateShortKorean(dateKey)) \($0.title)" } ?? "\(GeoUtils.formatDateShortKorean(dateKey)) 기록 없음")
    }

    private func shiftMonth(by offset: Int) {
        if let shifted = Self.calendar.date(byAdding: .month, value: offset, to: visibleMonthStart) {
            visibleMonthStart = shifted
        }
    }
}
