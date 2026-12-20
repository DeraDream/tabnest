import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var model: LibraryModel

    var body: some View {
        let prefs = model.library.preferences
        Form {
            Section {
                Picker("默认打开方式", selection: Binding(get: { prefs.mode }, set: {
                    model.send(Command(action: .configure, mode: $0))
                })) {
                    Label("弹窗", systemImage: "rectangle.bottomhalf.inset.filled").tag(Preferences.Mode.panel)
                    Label("独立页面", systemImage: "rectangle.on.rectangle").tag(Preferences.Mode.page)
                }.pickerStyle(.inline)
            } header: {
                Text("Safari 管理界面")
            } footer: {
                Text(prefs.mode == .panel ? "悬浮按钮在网页底部展开面板，扩展菜单使用 Safari 弹窗。" : "在当前窗口打开管理页，优先使用已有的管理标签页。")
            }
            Section {
                Toggle("显示悬浮按钮", isOn: Binding(get: { prefs.floating }, set: {
                    model.send(Command(action: .configure, floating: $0))
                }))
                Picker("贴边位置", selection: Binding(get: { prefs.edge }, set: {
                    model.send(Command(action: .configure, edge: $0))
                })) {
                    Text("左侧").tag(Preferences.Edge.left)
                    Text("右侧").tag(Preferences.Edge.right)
                }.disabled(!prefs.floating)
            } header: {
                Text("网页快捷入口")
            } footer: {
                Text("只在已授权的普通网页显示。可上下拖动，长按可对当前网站隐藏。更改后可刷新网页生效。")
            }
            if !prefs.hiddenHosts.isEmpty {
                Section("已隐藏的网站") {
                    ForEach(prefs.hiddenHosts, id: \.self) { host in
                        HStack {
                            Text(host)
                            Spacer()
                            Button("恢复") { model.send(Command(action: .configure, showHost: host)) }
                        }
                    }
                }
            }
            Section {
                NavigationLink("Safari 扩展启用指南") { SetupGuide() }
            } footer: {
                Text("工作区仅保存在本机。保存的是网页标题和完整网址，不含浏览历史、表单或页面进度。网址可能包含敏感信息。")
            }
        }.navigationTitle("设置")
    }
}

struct SetupGuide: View {
    var body: some View {
        List {
            if LibraryStore.groupDirectory == nil {
                Section("仅限 Safari 使用") {
                    Text("当前签名没有可用的共享 App Group。请在 Safari 的页匣扩展中管理工作区和设置，主 App 无法读取这些数据。重签时请保留扩展和共享组，更换签名可能导致原有数据不可见。")
                }
            }
            Section("1 · 开启扩展") {
                Text("在系统“设置”中找到 Safari（部分版本位于“App”中），进入“扩展”，打开“页匣”。")
            }
            Section("2 · 选择网站权限") {
                Text("允许访问你希望使用悬浮按钮的网站。也可以从 Safari 地址栏旁的页面菜单打开页匣。")
            }
            Section("3 · 保存一组标签页") {
                Text("打开普通网页并刷新，轻点叠页图标。在“当前标签”点“选择”，勾选网页，保存到工作区。只有你再次确认后才会尝试关闭原页。")
            }
            Section("使用范围") {
                Text("只列出 Safari 在当前窗口提供的、具有可读网址的普通 HTTP 和 HTTPS 标签页。无痕浏览、起始页和浏览器内部页面不参与管理。")
            }
        }.navigationTitle("启用页匣").navigationBarTitleDisplayMode(.inline)
    }
}
