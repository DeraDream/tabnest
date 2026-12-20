import Foundation
import SafariServices

final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let response = NSExtensionItem()
        do {
            guard let item = context.inputItems.first as? NSExtensionItem,
                  let message = item.userInfo?[SFExtensionMessageKey],
                  JSONSerialization.isValidJSONObject(message) else { throw LibraryError.invalid }
            let data = try JSONSerialization.data(withJSONObject: message)
            let command = try JSONDecoder().decode(Command.self, from: data)
            let library = try LibraryStore.onDevice().execute(command)
            let encoded = try command.action == .preferences
                ? JSONEncoder().encode(library.preferences)
                : JSONEncoder().encode(library)
            response.userInfo = [SFExtensionMessageKey: try JSONSerialization.jsonObject(with: encoded)]
        } catch {
            response.userInfo = [SFExtensionMessageKey: ["error": error.localizedDescription]]
        }
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }
}
