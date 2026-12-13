import StoreKit
import UIKit
import WebKit
import os

/// Pro subscriptions through the App Store, in the app only: an App Clip cannot sell.
/// The page asks with `await webkit.messageHandlers.retwinStore.postMessage({ type })`
/// (src/lib/nativeStore.ts) and gets each answer as a promise. Each answer comes from
/// transactions that StoreKit verified on this device. The page never decides Pro itself.
@MainActor
final class Store: NSObject, WKScriptMessageHandlerWithReply {
    /// The two plans in the App Store Connect group "Pro". Family Sharing stays off.
    static let products = ["app.retwin.pro.monthly", "app.retwin.pro.yearly"]
    static let changedEvent = "retwin-store-changed"

    weak var webView: WKWebView?
    var allowed: (WKSecurityOrigin) -> Bool = { _ in false }
    private var cache: [Product] = []
    private var updates: Task<Void, Never>?
    private static let log = Logger(subsystem: "app.retwin", category: "store")

    /// Call at launch. Renewals, refunds, Ask to Buy approvals and purchases on other
    /// devices arrive here, and the page asks for the status again.
    func start() {
        guard updates == nil else { return }
        updates = Task { [weak self] in
            for await result in Transaction.updates {
                if case .verified(let transaction) = result { await transaction.finish() }
                self?.changed()
            }
        }
    }

    private func changed() {
        webView?.evaluateJavaScript("dispatchEvent(new Event('\(Self.changedEvent)'))")
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, allowed(message.frameInfo.securityOrigin),
              let body = message.body as? [String: Any], let type = body["type"] as? String else {
            let origin = message.frameInfo.securityOrigin
            Self.log.error("Ignored a store message from \(origin.protocol, privacy: .public)://\(origin.host, privacy: .public):\(origin.port)")
            replyHandler(nil, "Not allowed.")
            return
        }
        Task {
            do {
                replyHandler(try await answer(type, body), nil)
            } catch {
                Self.log.error("\(type, privacy: .public) failed: \(error.localizedDescription, privacy: .public)")
                replyHandler(nil, error.localizedDescription)
            }
        }
    }

    private func answer(_ type: String, _ body: [String: Any]) async throws -> Any? {
        switch type {
        case "products":
            return try await load().map(Self.plan)
        case "status":
            return await status()
        case "buy":
            guard let id = body["id"] as? String, let product = try await load().first(where: { $0.id == id }) else {
                return "failed"
            }
            return try await buy(product)
        case "restore":
            // Signs in to the App Store if needed. Only on request: App Review 3.1.1.
            try await AppStore.sync()
            return await status()
        case "manage":
            guard let scene = webView?.window?.windowScene else { return nil }
            try await AppStore.showManageSubscriptions(in: scene)
            changed()
            return nil
        default:
            return nil
        }
    }

    private func load() async throws -> [Product] {
        if cache.count == Self.products.count { return cache }
        cache = try await Product.products(for: Self.products)
        return cache
    }

    private static func plan(_ product: Product) -> [String: Any] {
        let period = product.subscription?.subscriptionPeriod
        let name = period?.value == 1 ? (period?.unit == .year ? "year" : period?.unit == .month ? "month" : "") : ""
        return ["id": product.id, "name": product.displayName, "description": product.description,
                "price": product.displayPrice, "period": name]
    }

    private func buy(_ product: Product) async throws -> String {
        let result: Product.PurchaseResult
        if let scene = webView?.window?.windowScene {
            result = try await product.purchase(confirmIn: scene)
        } else {
            result = try await product.purchase()
        }
        switch result {
        case .success(.verified(let transaction)):
            await transaction.finish()
            return "purchased"
        case .success(.unverified(_, let error)):
            Self.log.error("Unverified purchase: \(error.localizedDescription, privacy: .public)")
            return "failed"
        case .pending:
            return "pending"
        case .userCancelled:
            return "cancelled"
        @unknown default:
            return "failed"
        }
    }

    /// Pro while StoreKit lists an active Pro subscription: subscribed or in the billing
    /// grace period. A refunded or revoked transaction does not count.
    private func status() async -> [String: Any] {
        var best: Transaction?
        for await result in Transaction.currentEntitlements {
            guard case .verified(let transaction) = result, Self.products.contains(transaction.productID),
                  transaction.revocationDate == nil else { continue }
            if best == nil || (transaction.expirationDate ?? .distantFuture) > (best?.expirationDate ?? .distantPast) {
                best = transaction
            }
        }
        guard let transaction = best else { return ["pro": false] }
        var reply: [String: Any] = ["pro": true, "product": transaction.productID]
        if let end = transaction.expirationDate { reply["expires"] = (end.timeIntervalSince1970 * 1000).rounded() }
        if let status = await transaction.subscriptionStatus, case .verified(let renewal) = status.renewalInfo {
            reply["willRenew"] = renewal.willAutoRenew
        }
        return reply
    }
}
