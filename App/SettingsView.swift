import SafariServices
import SwiftUI
import UIKit

struct SettingsView: View {
    @EnvironmentObject private var model: LibraryModel

    var body: some View {
        let prefs = model.library.preferences
        Form {
            Section("外观") {
                Picker("主题", selection: Binding(get: { prefs.theme }, set: {
                    model.send(Command(action: .configure, theme: $0))
                })) {
                    Text("跟随系统").tag(Preferences.Theme.system)
                    Text("日间").tag(Preferences.Theme.light)
                    Text("暗黑").tag(Preferences.Theme.dark)
                }.pickerStyle(.segmented)
            }
            Section {
                Picker("默认打开方式", selection: Binding(get: { prefs.mode }, set: {
                    model.send(Command(action: .configure, mode: $0))
                })) {
                    Text("弹窗").tag(Preferences.Mode.panel)
                    Text("独立页面").tag(Preferences.Mode.page)
                }.pickerStyle(.segmented)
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
                }.pickerStyle(.segmented).disabled(!prefs.floating)
            } header: {
                Text("网页快捷入口")
            } footer: {
                Text("只在已授权的普通网页显示。可上下拖动，长按可对当前网站隐藏。更改后可刷新网页生效。")
            }
            DuplicateSettings()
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

private struct DuplicateSettings: View {
    @EnvironmentObject private var model: LibraryModel

    var body: some View {
        let prefs = model.library.preferences
        Section {
            Picker("发现重复时", selection: Binding(get: { prefs.duplicateMode }, set: {
                model.send(Command(action: .configure, duplicateMode: $0))
            })) {
                Text("提醒").tag(Preferences.DuplicateMode.prompt)
                Text("自动切换").tag(Preferences.DuplicateMode.switchOnly)
                Text("不处理").tag(Preferences.DuplicateMode.off)
            }.pickerStyle(.segmented)
            Picker("匹配规则", selection: Binding(get: { prefs.duplicateRule }, set: {
                model.send(Command(action: .configure, duplicateRule: $0))
            })) {
                Text("完整网址").tag(Preferences.DuplicateRule.exact)
                Text("忽略锚点").tag(Preferences.DuplicateRule.ignoreFragment)
                Text("忽略常见追踪参数").tag(Preferences.DuplicateRule.ignoreTracking)
            }
            if prefs.duplicateMode == .prompt {
                Picker("提醒停留时间", selection: Binding(get: { prefs.reminderSeconds }, set: {
                    model.send(Command(action: .configure, reminderSeconds: $0))
                })) {
                    ForEach([3, 5, 10], id: \.self) { Text("\($0) 秒").tag($0) }
                    Text("手动关闭").tag(0)
                }
            }
            if !prefs.mutedHosts.isEmpty {
                NavigationLink("已排除的网站（\(prefs.mutedHosts.count)）") {
                    List(prefs.mutedHosts, id: \.self) { host in
                        HStack {
                            Text(host)
                            Spacer()
                            Button("恢复") { model.send(Command(action: .configure, unmuteHost: host)) }
                        }
                    }.navigationTitle("已排除的网站")
                }
            }
        } header: {
            Text("重复标签页")
        } footer: {
            Text("自动切换会保留两个标签页，不会自动关闭。匹配规则也用于手动筛选，不影响工作区。")
        }
    }
}

struct SetupGuide: View {
    @Environment(\.scenePhase) private var phase
    @State private var enabled: Bool?
    @State private var opening = false
    @State private var showManualSteps = false

    // A signing client may change the extension's bundle ID independently of the app.
    private static let extensionID: String? = {
        guard let plugins = Bundle.main.builtInPlugInsURL,
              let files = try? FileManager.default.contentsOfDirectory(at: plugins, includingPropertiesForKeys: nil)
        else { return nil }
        for file in files where file.pathExtension == "appex" {
            guard let bundle = Bundle(url: file),
                  let info = bundle.infoDictionary?["NSExtension"] as? [String: Any],
                  info["NSExtensionPointIdentifier"] as? String == "com.apple.Safari.web-extension"
            else { continue }
            return bundle.bundleIdentifier
        }
        return nil
    }()

    private var settingsPath: String {
        if #available(iOS 18, *) { return "设置 › App › Safari › 扩展 › 页匣" }
        return "设置 › Safari › 扩展 › 页匣"
    }

    private var settingsLabel: String {
        if #available(iOS 26.2, *), Self.extensionID != nil { return "打开 Safari 扩展设置" }
        return "打开系统设置"
    }

    private var heading: String {
        if Self.extensionID == nil { return "未找到 Safari 扩展" }
        return enabled == true ? "页匣已启用" : "在 Safari 中启用页匣"
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 22) {
                introduction
                VStack(spacing: 10) {
                    Button {
                        Task { await openSettings() }
                    } label: {
                        HStack(spacing: 10) {
                            Image(systemName: "gearshape.fill")
                            Text(settingsLabel)
                            Image(systemName: "arrow.up.right").font(.subheadline.bold())
                        }
                        .font(.headline)
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity, minHeight: 54)
                        .background(Color(red: 0.12, green: 0.4, blue: 0.73), in: RoundedRectangle(cornerRadius: 17))
                    }
                    .disabled(opening)
                    .accessibilityHint(settingsPath)
                    Text(settingsPath).font(.footnote).foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }
                instructions
                help
            }
            .frame(maxWidth: 540)
            .padding(.horizontal, 20)
            .padding(.vertical, 24)
            .frame(maxWidth: .infinity)
        }
        .background {
            Color(uiColor: .systemGroupedBackground).ignoresSafeArea()
            LinearGradient(colors: [.skyAccent.opacity(0.14), .clear], startPoint: .top, endPoint: .center)
                .ignoresSafeArea()
        }
        .navigationBarTitleDisplayMode(.inline)
        .task(id: phase) {
            guard phase == .active, let id = Self.extensionID else { return }
            if #available(iOS 26.2, *) {
                let state = try? await SFSafariExtensionManager.stateOfExtension(withIdentifier: id)
                if !Task.isCancelled { enabled = state?.isEnabled }
            }
        }
        .alert("请手动打开设置", isPresented: $showManualSteps) {
            Button("知道了", role: .cancel) {}
        } message: { Text(settingsPath) }
    }

    private var introduction: some View {
        VStack(spacing: 10) {
            Image(systemName: "square.on.square")
                .font(.system(size: 34, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 76, height: 76)
                .background(LinearGradient(colors: [Color(red: 0.62, green: 0.83, blue: 1), .blue, Color(red: 0.14, green: 0.36, blue: 0.7)],
                                           startPoint: .topLeading, endPoint: .bottomTrailing),
                            in: RoundedRectangle(cornerRadius: 22))
                .shadow(color: .skyAccent.opacity(0.18), radius: 12, y: 6)
                .overlay(alignment: .bottomTrailing) {
                    Image(systemName: enabled == true ? "checkmark.circle.fill" : "safari.fill")
                        .font(.system(size: 29)).foregroundStyle(enabled == true ? Color.skyAccent : .blue)
                        .padding(3).background(.white, in: Circle()).offset(x: 8, y: 5)
                }
                .padding(.bottom, 10)
                .accessibilityHidden(true)
            Text(heading).font(.title2.bold()).accessibilityAddTraits(.isHeader)
            if Self.extensionID == nil {
                Text("请重新签名安装，选择“保留所有扩展”。仅打开设置无法恢复已移除的扩展。")
                    .font(.subheadline).foregroundStyle(.secondary)
            } else {
                Text("搜索标签页，把一组网页保存到工作区。")
                    .font(.subheadline).foregroundStyle(.secondary)
            }
        }.multilineTextAlignment(.center)
    }

    private var instructions: some View {
        VStack(alignment: .leading, spacing: 16) {
            step(enabled == true ? "checkmark" : "1", enabled == true ? "扩展已开启" : "允许使用页匣",
                 "在扩展设置中打开“允许扩展”，并授权你想使用页匣的网站。")
            Divider().padding(.leading, 44)
            step("2", "回到 Safari 刷新网页", "轻点网页边缘的叠页按钮，或从地址栏旁的页面菜单选择“页匣”。")
            Divider().padding(.leading, 44)
            step("3", "保存第一组标签页", "在“当前标签”中点“选择”，勾选网页，再点“保存到工作区”。")
        }
        .padding(18)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 22))
    }

    private func step(_ number: String, _ title: String, _ detail: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Group {
                if number == "checkmark" { Image(systemName: number) } else { Text(number) }
            }
            .font(.subheadline.bold()).foregroundStyle(Color.skyAccent)
            .frame(width: 32, height: 32).background(Color.skyAccent.opacity(0.12), in: Circle())
            VStack(alignment: .leading, spacing: 5) {
                Text(title).font(.headline)
                Text(detail).font(.subheadline).foregroundStyle(.secondary).lineSpacing(3)
            }
        }.accessibilityElement(children: .combine)
    }

    private var help: some View {
        VStack(spacing: 0) {
            if LibraryStore.groupDirectory == nil {
                DisclosureGroup {
                    Text("当前签名缺少共享 App Group。请在 Safari 的页匣扩展内管理工作区和设置，主 App 无法读取这些数据。重新签名时请保留扩展和共享组；更换签名可能导致原有数据不可见。")
                        .font(.subheadline).foregroundStyle(.secondary).padding(.vertical, 10)
                } label: {
                    Label("为什么只能在 Safari 中管理？", systemImage: "info.circle")
                }
                Divider().padding(.vertical, 4)
            }
            DisclosureGroup {
                Text("请先授权网站并刷新普通网页。页匣只列出当前窗口中可读取网址的 HTTP 和 HTTPS 标签页，不包括无痕浏览、起始页和浏览器内部页面。")
                    .font(.subheadline).foregroundStyle(.secondary).padding(.vertical, 10)
            } label: {
                Label("找不到按钮或标签页？", systemImage: "questionmark.circle")
            }
        }
        .font(.subheadline.weight(.medium))
        .padding(.horizontal, 18).padding(.vertical, 10)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20))
    }

    @MainActor
    private func openSettings() async {
        guard !opening else { return }
        opening = true
        defer { opening = false }
        if #available(iOS 26.2, *), let id = Self.extensionID {
            do {
                try await SFSafariSettings.openExtensionsSettings(forIdentifiers: [id])
                return
            } catch { /* Fall back to the general Settings entry below. */ }
        }
        // Older iOS versions have no public Safari deep link. App-Prefs is best effort.
        let safari: String
        if #available(iOS 18, *) { safari = "App-Prefs:com.apple.mobilesafari" }
        else { safari = "App-Prefs:root=SAFARI&path=WEB_EXTENSIONS" }
        for address in [safari, UIApplication.openSettingsURLString] {
            if let url = URL(string: address), await UIApplication.shared.open(url) { return }
        }
        showManualSteps = true
    }
}
