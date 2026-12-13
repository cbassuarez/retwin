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
    /// A Debug run with RETWIN_AR_PROBE=1 starts ARKit at launch and loads no page.
    /// It tells an ARKit problem on the device from a problem with the page.
    #if DEBUG
    /// RETWIN_AR_PROBE=bare also leaves out the web view, and =capture runs a plain
    /// camera capture instead of ARKit.
    static let probe = ["1", "bare", "capture"].contains(ProcessInfo.processInfo.environment["RETWIN_AR_PROBE"] ?? "")
    static let bare = ["bare", "capture"].contains(ProcessInfo.processInfo.environment["RETWIN_AR_PROBE"] ?? "")
    #else
    static let probe = false
    static let bare = false
    #endif
    /// The app's first page. A Debug run of the app can name one in its scheme
    /// (RETWIN_OPEN), the way an invocation names the App Clip's.
    static var start: URL {
        #if DEBUG
        if let value = ProcessInfo.processInfo.environment["RETWIN_OPEN"], let url = URL(string: value),
           let page = page(for: url) { return page }
        #endif
        return origin
    }
    /// The site's public host. App Clip invocations and universal links always use it,
    /// also in a Debug build that opens a development server.
    static let site = "retwin.app"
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

    /// The page for an invocation or a universal link, or nil for another site. The
    /// query and the fragment carry the plan and the camera mark, so both stay.
    static func page(for url: URL) -> URL? {
        let local = sameSite(url)
        guard local || (url.scheme == "https" && url.host?.lowercased() == site),
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              var page = URLComponents(url: origin, resolvingAgainstBaseURL: false) else { return nil }
        let base = page.path.hasSuffix("/") ? page.path : page.path + "/"
        // The public site has its start page at the root.
        let root = local ? base : "/"
        guard parts.path.hasPrefix(root) || parts.path + "/" == root else { return nil }
        var rest = String(parts.path.dropFirst(min(root.count, parts.path.count)))
        if rest == "c" || rest.hasPrefix(clipPath) { rest = "" }
        page.path = base + rest
        page.percentEncodedQuery = parts.percentEncodedQuery
        page.percentEncodedFragment = parts.percentEncodedFragment
        return page.url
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
