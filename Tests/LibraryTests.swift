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
        let file = directory.appendingPathComponent("library.json")
        let legacy = #"{"preferences":{"mode":"page","floating":false,"edge":"left","hiddenHosts":["kept.test"]},"workspaces":[{"id":"C5947DBB-6296-42DD-9F97-30D39E076905","name":"旧版","pages":[{"title":"旧页","url":"https://kept.test/"}]}]}"#
        try Data(legacy.utf8).write(to: file)
        let migrated = try snapshot()
        precondition(migrated.preferences == Preferences(mode: .page, floating: false, edge: .left, hiddenHosts: ["kept.test"]))
        precondition(migrated.preferences.theme == .system)
        precondition(migrated.preferences.duplicateMode == .prompt && migrated.preferences.duplicateRule == .exact)
        precondition(migrated.preferences.reminderSeconds == 5 && migrated.preferences.mutedHosts.isEmpty)
        let patch = #"{"action":"configure","theme":"dark","duplicateMode":"switchOnly","duplicateRule":"ignoreTracking","reminderSeconds":0,"muteHost":"kept.test"}"#
        _ = try safari.execute(JSONDecoder().decode(Command.self, from: Data(patch.utf8)))
        let changed = try app.execute(Command(action: .configure, muteHost: "kept.test"))
        precondition(changed.preferences.mutedHosts == ["kept.test"] && changed.preferences.reminderSeconds == 0)
        precondition(changed.preferences.duplicateMode == .switchOnly && changed.preferences.duplicateRule == .ignoreTracking)
        precondition(changed.preferences.theme == .dark)
        _ = try app.execute(Command(action: .configure, theme: .light))
        let restored = try safari.execute(Command(action: .configure, unmuteHost: "kept.test"))
        precondition(restored.preferences.theme == .light)
        precondition(restored.preferences.mutedHosts.isEmpty && restored.preferences.hiddenHosts == ["kept.test"])
        precondition(restored.workspaces == migrated.workspaces && restored.workspaces[0].pages[0].title == "旧页")
        try expect(.invalid, Command(action: .configure, duplicateMode: .off, reminderSeconds: -1))
        try FileManager.default.removeItem(at: file)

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
        precondition(back == removed && back.workspaces[0].savedAt != nil)
        let timed = try safari.execute(Command(action: .remind, id: id, remindAt: 2000000000))
        precondition(timed.workspaces[0].remindAt == 2000000000)
        try expect(.modified, Command(action: .finishRestore, snapshot: back.workspaces[0]))
        let other = Workspace(id: id, name: "资料", pages: [two], savedAt: 1700000000, remindAt: 2000000000)
        let unsafe = Workspace(id: UUID(), name: "失败", pages: [SavedPage(title: "bad", url: "javascript:bad()")])
        try expect(.invalidURL, Command(action: .importBackup, backup: [unsafe, other]))
        let imported = try safari.execute(Command(action: .importBackup, backup: [other, timed.workspaces[0]]))
        let copy = imported.workspaces[0]
        precondition(imported.workspaces.count == 2 && copy.id != id && copy.name == "资料 (2)")
        precondition(copy.remindAt == nil && copy.savedAt == 1700000000 && copy.pages == [two])
        let again = try app.execute(Command(action: .importBackup, backup: [other]))
        precondition(again == imported)
        let finished = try safari.execute(Command(action: .finishRestore, snapshot: copy))
        precondition(finished == timed)
        _ = try safari.execute(Command(action: .remind, id: id))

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
