import SwiftUI

@main
struct ShellApp: App {
    /// The App Clip waits for its invocation URL. The app opens the start page, like the Home Screen app.
    @State private var address: URL? = Shell.isClip || Shell.probe ? nil : Shell.start

    var body: some Scene {
        WindowGroup {
            ShellView(address: address)
                .ignoresSafeArea()
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    if let url = activity.webpageURL { address = Shell.page(for: url) ?? Shell.origin }
                }
                .onOpenURL { url in
                    if let page = Shell.page(for: url) { address = page }
                }
                .task {
                    // Without an invocation (for example from the App Library), show the start page.
                    try? await Task.sleep(for: .seconds(1))
                    if address == nil && !Shell.probe { address = Shell.origin }
                }
        }
    }
}

struct ShellView: UIViewControllerRepresentable {
    let address: URL?
    func makeUIViewController(context: Context) -> ShellController { ShellController() }
    func updateUIViewController(_ controller: ShellController, context: Context) {
        if let address { controller.open(address) }
    }
}
