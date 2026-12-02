import SwiftUI

struct RootTabView: View {
    @Environment(WaytraceStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        @Bindable var bindableStore = store

        ZStack(alignment: .top) {
            TabView(selection: $bindableStore.activeTab) {
                TimelineScreen()
                    .tabItem {
                        Label("타임라인", systemImage: "map.fill")
                    }
                    .tag(AppTab.timeline)

                ExploreView()
                    .tabItem {
                        Label("기록", systemImage: "calendar")
                    }
                    .tag(AppTab.explore)

                StatsView()
                    .tabItem {
                        Label("통계", systemImage: "chart.bar.fill")
                    }
                    .tag(AppTab.stats)

                SettingsView()
                    .tabItem {
                        Label("설정", systemImage: "gearshape.fill")
                    }
                    .tag(AppTab.settings)
            }
            .tint(WaytraceTheme.accent(for: colorScheme))

            if let toast = store.toastMessage {
                Text(toast)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.primary)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 11)
                    .glassSurface(in: Capsule())
                    .padding(.top, 8)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .zIndex(100)
            }
        }
        .animation(.spring(response: 0.32, dampingFraction: 0.85), value: store.toastMessage)
        .fullScreenCover(item: $bindableStore.activeDetailSegment, onDismiss: {
            if store.timelineFile != nil { store.showImporter = true }
        }) { segment in
            TransportDetailContainer(journey: segment)
                .environment(store)
                .preferredColorScheme(store.preferredColorScheme)
        }
        .sheet(isPresented: $bindableStore.showImporter, onDismiss: {
            store.timelineFile = nil
        }) {
            GoogleTimelineImporterView()
                .environment(store)
                .preferredColorScheme(store.preferredColorScheme)
        }
        .preferredColorScheme(store.preferredColorScheme)
    }
}
