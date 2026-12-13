import Foundation

/// Where the web view may go. Mirrors src/app/accountClient.ts and src/lib/appClip.ts.
enum Shell {
    /// The site, from the RETWIN_ORIGIN build setting.
    static let origin: URL = {
        let value = Bundle.main.object(forInfoDictionaryKey: "RetwinOrigin") as? String ?? ""
        guard let url = URL(string: value), url.scheme == "https" || url.scheme == "http", url.host != nil else {
            return URL(string: "https://retwin.app/")!
        }
        return url
    }()
    static let isClip = Bundle.main.object(forInfoDictionaryKey: "NSAppClip") != nil
    static let accounts = "accounts.retwin.app"
    static let issuer = "retwin.us.auth0.com"
    /// The App Clip's invocation path. The page itself is the site's start page.
    static let clipPath = "c/"

    enum Route: Equatable {
        case inside, signIn, signOut(URL?), outside, ignore
    }

    static func sameSite(_ url: URL) -> Bool {
        url.scheme == origin.scheme && url.host?.lowercased() == origin.host?.lowercased() && url.port == origin.port
    }

    /// The page for an invocation or a universal link, or nil for another site.
    static func page(for url: URL) -> URL? {
        guard sameSite(url), var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let base = origin.path.hasSuffix("/") ? origin.path : origin.path + "/"
        if parts.path == base + "c" || parts.path.hasPrefix(base + clipPath) { parts.path = base }
        return parts.url
    }

    static func route(_ url: URL) -> Route {
        switch url.scheme?.lowercased() {
        case "about", "blob": return .inside
        case "http", "https": break
        case nil: return .ignore
        default: return .outside
        }
        let host = url.host?.lowercased()
        if sameSite(url) || (url.scheme == "https" && host == accounts) { return .inside }
        if url.scheme == "https" && host == issuer {
            if url.path == "/authorize" { return .signIn }
            if url.path == "/v2/logout" {
                // Sign-in uses a private browser session, so there is no Auth0 session to end.
                let next = URLComponents(url: url, resolvingAgainstBaseURL: false)?
                    .queryItems?.first { $0.name == "returnTo" }?.value.flatMap(URL.init(string:))
                return .signOut(next.flatMap { sameSite($0) ? $0 : nil })
            }
        }
        return .outside
    }
}
