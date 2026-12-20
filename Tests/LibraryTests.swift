import Foundation

@main
struct LibraryTests {
    static func main() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: directory) }
        let app = LibraryStore(directory: directory)
        let safari = LibraryStore(directory: directory)
        func snapshot() throws -> Library { try app.execute(Command(action: .load)) }
        func expect(_ expected: LibraryError, _ command: Command) throws {
            let before = try snapshot()
            do {
                _ = try safari.execute(command)
                fatalError("Failed to reject \(command)")
            } catch let error as LibraryError { precondition(error == expected) }
            let after = try snapshot()
            precondition(before == after, "Rejected command changed data")
        }

        let groups = LibraryStore.groupCandidates(original: "group.TabNest", provisioned: [
            "group.Other", "group.TabNestCopy", "group.TabNest.TEAMID"
        ])
        precondition(groups == ["group.TabNest.TEAMID", "group.TabNest"])
        let initial = try snapshot()
        precondition(initial == Library() && initial.preferences.mode == .panel)
        let data = Data(#"{"action":"configure","mode":"page","edge":"left","floating":false}"#.utf8)
        _ = try app.execute(JSONDecoder().decode(Command.self, from: data))
        let updated = try safari.execute(Command(action: .configure, hideHost: "example.com"))
        precondition(updated.preferences == Preferences(mode: .page, floating: false, edge: .left, hiddenHosts: ["example.com"]))
        let visible = try app.execute(Command(action: .configure, showHost: "example.com"))
        precondition(visible.preferences.hiddenHosts.isEmpty)

        let one = SavedPage(title: "研究", url: "https://example.com/?page=1")
        let two = SavedPage(title: "旅行", url: "https://example.com/?page=2")
        let result = try safari.execute(Command(action: .save, name: "  Project  ", pages: [one, one]))
        let id = result.workspaces[0].id
        precondition(result.workspaces[0].name == "Project" && result.workspaces[0].pages == [one])
        try expect(.name, Command(action: .save, name: " "))
        try expect(.duplicate, Command(action: .save, name: "project"))
        try expect(.missing, Command(action: .save, id: UUID(), pages: [two]))
        for bad in ["javascript:void(0)", "file:///tmp/document", "https://a:b@example.com/", "not a URL"] {
            try expect(.invalidURL, Command(action: .save, id: id, pages: [two, SavedPage(title: "bad", url: bad)]))
        }
        _ = try safari.execute(Command(action: .save, id: id, pages: [one, two]))
        let renamed = try app.execute(Command(action: .rename, id: id, name: "资料"))
        precondition(renamed.workspaces[0].pages == [one, two] && renamed.workspaces[0].matches("旅行"))
        let removed = try app.execute(Command(action: .remove, id: id, url: two.url))
        precondition(removed.workspaces[0].pages == [one])
        let back = try JSONDecoder().decode(Library.self, from: JSONEncoder().encode(removed))
        precondition(back == removed)

        let writers = DispatchQueue(label: "writers", attributes: .concurrent)
        let pending = DispatchGroup()
        for store in [app, safari] {
            let prefix = UUID().uuidString
            writers.async(group: pending) {
                for i in 1...10 {
                    let item = SavedPage(title: String(i), url: "https://example.com/\(prefix)/\(i)")
                    do { _ = try store.execute(Command(action: .save, id: id, pages: [item])) }
                    catch { fatalError(error.localizedDescription) }
                }
            }
        }
        pending.wait()
        let merged = try snapshot()
        precondition(merged.workspaces[0].pages.count == 21)
        let deleted = try app.execute(Command(action: .delete, id: id))
        precondition(deleted.workspaces.isEmpty && deleted.preferences.mode == .page)

        let file = directory.appendingPathComponent("library.json")
        let corrupt = Data("not JSON".utf8)
        try corrupt.write(to: file)
        do {
            _ = try app.execute(Command(action: .save, name: "No data loss"))
            fatalError("Invalid data must not be overwritten")
        } catch is DecodingError {}
        let contents = try Data(contentsOf: file)
        precondition(contents == corrupt)
        print("Swift: preferences, persistence, validation, merge, concurrent access and corruption checks passed")
    }
}
