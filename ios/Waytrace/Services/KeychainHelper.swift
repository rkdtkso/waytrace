import Foundation
import Security

enum APIKeyKind: String, CaseIterable {
    case dataGoKrKey = "data_go_kr_service_key"
    case openSkyClientId = "opensky_client_id"
    case openSkyClientSecret = "opensky_client_secret"
}

enum KeychainHelper {
    private static let service = "com.waytrace.app.apikeys"

    @discardableResult
    static func save(_ kind: APIKeyKind, value: String) -> Bool {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            delete(kind)
            return true
        }
        guard let data = trimmed.data(using: .utf8) else { return false }

        delete(kind)

        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: kind.rawValue,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
            kSecValueData as String: data,
        ]
        return SecItemAdd(query as CFDictionary, nil) == errSecSuccess
    }

    static func load(_ kind: APIKeyKind) -> String {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: kind.rawValue,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess,
              let data = result as? Data,
              let str = String(data: data, encoding: .utf8) else {
            return ""
        }
        return str
    }

    @discardableResult
    static func delete(_ kind: APIKeyKind) -> Bool {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: kind.rawValue,
        ]
        let status = SecItemDelete(query as CFDictionary)
        return status == errSecSuccess || status == errSecItemNotFound
    }

    static var hasDataGoKrKey: Bool {
        !load(.dataGoKrKey).isEmpty
    }

    static var hasOpenSkyCredentials: Bool {
        !load(.openSkyClientId).isEmpty && !load(.openSkyClientSecret).isEmpty
    }
}
