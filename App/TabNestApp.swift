import SwiftUI
import UIKit

extension Color {
    static let skyAccent = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0.55, green: 0.79, blue: 1, alpha: 1)
            : UIColor(red: 0.13, green: 0.41, blue: 0.74, alpha: 1)
    })
}

@MainActor
final class LibraryModel: ObservableObject {
    @Published private(set) var library = Library()
    @Published var failure: String?
    private let queue = DispatchQueue(label: "TabNest.library")

    func send(_ command: Command) {
        queue.async {
            do {
                let snapshot = try LibraryStore.onDevice().execute(command)
                DispatchQueue.main.async { self.library = snapshot }
            } catch {
                DispatchQueue.main.async { self.failure = error.localizedDescription }
            }
        }
    }
}

@main
struct TabNestApp: App {
    @StateObject private var model = LibraryModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            if LibraryStore.groupDirectory == nil {
                NavigationStack { SetupGuide().toolbar(.hidden, for: .navigationBar) }.tint(.skyAccent)
            } else {
                libraryTabs
            }
        }
    }

    private var appearance: ColorScheme? {
        switch model.library.preferences.theme {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }

    private var libraryTabs: some View {
            TabView {
                NavigationStack { WorkspaceList() }
                    .tabItem { Label("工作区", systemImage: "square.stack.3d.up.fill") }
                NavigationStack { SettingsView() }
                    .tabItem { Label("设置", systemImage: "gearshape.fill") }
            }
            .environmentObject(model)
            .tint(.skyAccent)
            .preferredColorScheme(appearance)
            .onChange(of: phase, initial: true) { _, phase in
                if phase == .active { model.send(Command(action: .load)) }
            }
            .alert("操作未完成", isPresented: Binding(get: { model.failure != nil }, set: { _ in model.failure = nil })) {
                Button("好", role: .cancel) {}
            } message: { Text(model.failure ?? "") }
    }
}

struct WorkspaceList: View {
    @EnvironmentObject private var model: LibraryModel
    @State private var query = ""
    @State private var naming = false
    @State private var name = ""
    @State private var deleting: Workspace?

    var body: some View {
        let workspaces = model.library.workspaces.filter { $0.matches(query) }
        List {
            if model.library.workspaces.isEmpty && query.isEmpty {
                Section {
                    VStack(alignment: .leading, spacing: 14) {
                        Image(systemName: "rectangle.stack.badge.plus").font(.largeTitle).foregroundStyle(Color.skyAccent)
                        Text("把打开的网页收进工作区").font(.headline)
                        Text("在 Safari 的页匣中打开“工作区”，可快速暂存所有标签页，也可以手动选择要保留的网页。")
                            .font(.subheadline).foregroundStyle(.secondary)
                        Button("新建工作区") { name = ""; naming = true }
                            .buttonStyle(.borderedProminent)
                    }.padding(.vertical, 12)
                }
                Section { NavigationLink("如何在 Safari 中启用？") { SetupGuide() } }
            } else if workspaces.isEmpty {
                ContentUnavailableView.search(text: query)
            } else {
                Section("已保存 · \(workspaces.count) 个工作区") {
                    ForEach(workspaces) { workspace in
                        NavigationLink {
                            WorkspaceView(id: workspace.id, query: workspace.name.localizedCaseInsensitiveContains(query) ? "" : query)
                        } label: {
                            HStack(spacing: 14) {
                                Image(systemName: "folder.fill").font(.title3).foregroundStyle(Color.skyAccent)
                                    .frame(width: 46, height: 46).background(Color.skyAccent.opacity(0.1), in: RoundedRectangle(cornerRadius: 14))
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(workspace.name).font(.headline).lineLimit(1)
                                    if let saved = workspace.savedAt {
                                        Text(Date(timeIntervalSince1970: Double(saved)), format: .dateTime.month().day().hour().minute())
                                            .font(.caption).foregroundStyle(.secondary)
                                    } else {
                                        Text(workspace.pages.first?.webURL?.host ?? "暂无网页")
                                            .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                                    }
                                }
                                Spacer()
                                Text("\(workspace.pages.count)").monospacedDigit().foregroundStyle(.secondary)
                            }.padding(.vertical, 5)
                        }
                        .swipeActions(allowsFullSwipe: false) {
                            Button("删除", role: .destructive) { deleting = workspace }
                        }
                    }
                }
            }
        }
        .navigationTitle("工作区")
        .searchable(text: $query, prompt: "搜索工作区、网页或网址")
        .toolbar {
            Button { name = ""; naming = true } label: { Label("新建工作区", systemImage: "plus") }
        }
        .alert("新建工作区", isPresented: $naming) {
            TextField("工作区名称", text: $name)
            Button("取消", role: .cancel) {}
            Button("创建") { model.send(Command(action: .save, name: name)) }
        }
        .alert("删除工作区？", isPresented: Binding(get: { deleting != nil }, set: { _ in deleting = nil }), presenting: deleting) { item in
            Button("删除", role: .destructive) { model.send(Command(action: .delete, id: item.id)) }
            Button("取消", role: .cancel) {}
        } message: { item in Text("将移除“\(item.name)”和其中的 \(item.pages.count) 个网址，不会关闭 Safari 标签页。") }
    }
}

struct WorkspaceView: View {
    @EnvironmentObject private var model: LibraryModel
    let id: UUID
    @State var query: String
    @State private var renaming = false
    @State private var name = ""
    @State private var removing: SavedPage?

    var body: some View {
        if let workspace = model.library.workspaces.first(where: { $0.id == id }) {
            let pages = workspace.pages.filter {
                query.isEmpty || $0.title.localizedCaseInsensitiveContains(query) || $0.url.localizedCaseInsensitiveContains(query)
            }
            List {
                if pages.isEmpty {
                    ContentUnavailableView(query.isEmpty ? "暂无网页" : "没有匹配的网页", systemImage: "doc.text.magnifyingglass")
                }
                ForEach(pages) { page in
                    if let url = page.webURL {
                        Link(destination: url) {
                            HStack {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text(page.title.isEmpty ? page.url : page.title).foregroundStyle(Color.primary).lineLimit(2)
                                    Text(page.url).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                                }
                                Spacer()
                                Image(systemName: "arrow.up.right")
                            }.padding(.vertical, 6)
                        }
                        .swipeActions(allowsFullSwipe: false) {
                            Button("移除", role: .destructive) { removing = page }
                        }
                    }
                }
            }
            .navigationTitle(workspace.name)
            .searchable(text: $query, prompt: "搜索网页")
            .toolbar { Button("重命名") { name = workspace.name; renaming = true } }
            .alert("重命名工作区", isPresented: $renaming) {
                TextField("工作区名称", text: $name)
                Button("取消", role: .cancel) {}
                Button("保存") { model.send(Command(action: .rename, id: id, name: name)) }
            }
            .alert("从工作区移除？", isPresented: Binding(get: { removing != nil }, set: { _ in removing = nil }), presenting: removing) { page in
                Button("移除", role: .destructive) { model.send(Command(action: .remove, id: id, url: page.url)) }
                Button("取消", role: .cancel) {}
            } message: { _ in Text("不会关闭 Safari 中的标签页。") }
        } else {
            ContentUnavailableView("工作区已移除", systemImage: "folder.badge.questionmark")
        }
    }
}
