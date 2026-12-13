import AuthenticationServices
import UIKit

/// Sign-in runs in Apple's web authentication sheet, because Google and Apple
/// refuse sign-in inside an app's web view. The sheet stops at the accounts
/// service's callback, and the web view loads it to finish sign-in
/// (fulfillment/accounts/worker.ts). That needs the webcredentials entry
/// that the accounts service serves.
@MainActor
final class SignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?
    private weak var window: UIWindow?

    func start(_ url: URL, window: UIWindow?, done: @escaping @MainActor (URL?) -> Void) {
        guard session == nil else { return }
        self.window = window
        let callback = ASWebAuthenticationSession.Callback.https(host: Shell.accounts, path: "/callback")
        let session = ASWebAuthenticationSession(url: url, callback: callback) { [weak self] result, _ in
            Task { @MainActor in
                self?.session = nil
                done(result)
            }
        }
        session.presentationContextProvider = self
        // A private session shares no Safari cookies: each sign-in starts clean,
        // and signing out needs no second sheet.
        session.prefersEphemeralWebBrowserSession = true
        self.session = session
        if !session.start() {
            self.session = nil
            done(nil)
        }
    }

    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated { window ?? ASPresentationAnchor() }
    }
}
