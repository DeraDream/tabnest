import Foundation
#if canImport(Darwin)
import Darwin
#else
import Glibc
#endif

struct Preferences: Codable, Equatable {
    enum Mode: String, Codable { case panel, page }
    enum Edge: String, Codable { case left, right }
    var mode: Mode = .panel
    var floating = true
    var edge: Edge = .right
    var hiddenHosts: [String] = []
}

struct SavedPage: Codable, Identifiable, Equatable {
    let title: String
    let url: String
    var id: String { url }

    var webURL: URL? {
        guard let parsed = URL(string: url), let scheme = parsed.scheme?.lowercased(),
              ["http", "https"].contains(scheme), parsed.host?.isEmpty == false,
              parsed.user == nil, parsed.password == nil else { return nil }
        return parsed
    }
}

struct Workspace: Codable, Identifiable, Equatable {
    let id: UUID
    var name: String
    var pages: [SavedPage]

    func matches(_ query: String) -> Bool {
        query.isEmpty || name.localizedCaseInsensitiveContains(query) || pages.contains {
            $0.title.localizedCaseInsensitiveContains(query) || $0.url.localizedCaseInsensitiveContains(query)
        }
    }
}

struct Library: Codable, Equatable {
    var preferences = Preferences()
    var workspaces: [Workspace] = []
}

// The app and native messaging handler both submit patches, never a stale full snapshot.
struct Command: Codable {
    enum Action: String, Codable { case load, preferences, configure, save, rename, delete, remove }
    var action: Action
    var id: UUID?
    var name: String?
    var pages: [SavedPage]?
    var url: String?
    var mode: Preferences.Mode?
    var floating: Bool?
    var edge: Preferences.Edge?
    var hideHost: String?
    var showHost: String?
}

enum LibraryError: String, LocalizedError {
    case group = "共享容器不可用，请检查 App 和扩展的 App Groups 签名。"
    case busy = "数据正在更新，请稍后重试。"
    case name = "请输入 1 到 40 个字符的工作区名称。"
    case duplicate = "已有同名工作区。"
    case missing = "工作区或网页已被移除，请刷新。"
    case invalidURL = "只能保存不含登录凭据的 HTTP 或 HTTPS 网页。"
    case invalid = "无法识别请求。"
    var errorDescription: String? { rawValue }
}

extension Library {
    private func validName(_ input: String?, excluding id: UUID?) throws -> String {
        let name = (input ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...40).contains(name.count) else { throw LibraryError.name }
        guard !workspaces.contains(where: { $0.id != id && $0.name.caseInsensitiveCompare(name) == .orderedSame })
        else { throw LibraryError.duplicate }
        return name
    }

    mutating func apply(_ command: Command) throws {
        switch command.action {
        case .load, .preferences: break
        case .configure:
            if let mode = command.mode { preferences.mode = mode }
            if let edge = command.edge { preferences.edge = edge }
            if let floating = command.floating { preferences.floating = floating }
            if let host = command.hideHost, !host.isEmpty, !preferences.hiddenHosts.contains(host) {
                preferences.hiddenHosts.append(host)
            }
            if let host = command.showHost { preferences.hiddenHosts.removeAll { $0 == host } }
        case .save:
            let pages = command.pages ?? []
            guard pages.allSatisfy({ $0.webURL != nil }) else { throw LibraryError.invalidURL }
            var workspace: Workspace
            if let id = command.id {
                guard let index = workspaces.firstIndex(where: { $0.id == id }) else { throw LibraryError.missing }
                workspace = workspaces.remove(at: index)
            } else {
                workspace = Workspace(id: UUID(), name: try validName(command.name, excluding: nil), pages: [])
            }
            var seen = Set(workspace.pages.map(\.url))
            workspace.pages.append(contentsOf: pages.filter { seen.insert($0.url).inserted })
            workspaces.insert(workspace, at: 0)
        case .rename, .delete, .remove:
            guard let index = workspaces.firstIndex(where: { $0.id == command.id }) else { throw LibraryError.missing }
            switch command.action {
            case .rename:
                workspaces[index].name = try validName(command.name, excluding: command.id)
            case .delete:
                workspaces.remove(at: index)
            case .remove:
                guard let url = command.url, workspaces[index].pages.contains(where: { $0.url == url })
                else { throw LibraryError.missing }
                workspaces[index].pages.removeAll { $0.url == url }
            default: break
            }
        }
    }
}

struct LibraryStore {
    let directory: URL

    // AltStore writes the provisioned names into both bundles after re-signing.
    static func groupCandidates(original: String, provisioned: [String]) -> [String] {
        provisioned.filter { $0.hasPrefix(original + ".") } + [original]
    }

    #if os(iOS)
    static let groupDirectory: URL? = {
        let info = Bundle.main.infoDictionary
        guard let original = info?["SharedGroup"] as? String else { return nil }
        let provisioned = info?["ALTAppGroups"] as? [String] ?? []
        for id in groupCandidates(original: original, provisioned: provisioned) {
            if let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: id) { return url }
        }
        return nil
    }()

    static func onDevice() throws -> Self {
        if let directory = groupDirectory { return Self(directory: directory) }
        // Without a common entitlement, only the Safari handler may save data.
        // Do not silently create a second, divergent library in the containing app.
        guard Bundle.main.bundleURL.pathExtension == "appex" else { throw LibraryError.group }
        let directory = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                   appropriateFor: nil, create: true)
        return Self(directory: directory)
    }
    #endif

    func execute(_ command: Command) throws -> Library {
        // Lock a separate inode: atomic replacement changes the JSON file's inode.
        let lock = open(directory.appendingPathComponent("library.lock").path, O_CREAT | O_RDWR, 0o600)
        guard lock >= 0 else { throw LibraryError.group }
        defer { close(lock) }
        for attempt in 0...40 {
            if flock(lock, LOCK_EX | LOCK_NB) == 0 { break }
            guard attempt < 40, errno == EWOULDBLOCK else { throw LibraryError.busy }
            usleep(5_000)
        }
        let file = directory.appendingPathComponent("library.json")
        var library: Library
        do {
            library = try JSONDecoder().decode(Library.self, from: Data(contentsOf: file))
        } catch CocoaError.fileReadNoSuchFile {
            library = Library()
        }
        try library.apply(command)
        if command.action != .load && command.action != .preferences {
            try JSONEncoder().encode(library).write(to: file, options: .atomic)
        }
        return library
    }
}
