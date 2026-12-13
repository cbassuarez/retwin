# retwin on iPhone: App Clip and app

Safari on iPhone has no WebXR, so it cannot run the camera. The App Clip is the camera path on iPhone. It opens from the phone code without an install. Apple requires a full app around an App Clip. Here that app is the same web view, and it looks like the Home Screen app.

Both open https://retwin.app in a web view. While the page runs the camera, ARKit runs under the page:

- [XRBridge.swift](Shared/XRBridge.swift) sends each ARKit frame to the page.
- [nativeXR.ts](../../src/lib/nativeXR.ts) gives that frame to the camera code as WebXR. The camera code is the same one that runs in Chrome on Android.

There is no third-party code.

## The camera handoff

The App Clip runs only the camera. The layout and its steps stay in Safari.

1. In Safari, the camera step's Open camera button opens `/c/?camera#receive=…`. The fragment is the encrypted plan with its tape. `?camera` marks it as a plan from Safari on the same phone.
2. iPhone shows the App Clip card. The App Clip loads the site with the same query and fragment. It saves the plan, with no phone code check, and starts the camera at once.
3. Back in Safari, the `/c/` page returns to the step that opened it.

A phone code from a computer also opens the App Clip. That plan still shows its code check first, then opens the camera. Inside the app or the App Clip the page never offers the App Clip again: the camera opens in place.

## What crosses the bridge

| Data | Use |
|---|---|
| Camera pose and projection | three.js draws the plan over ARKit's camera view |
| Hit along the camera axis | Floor placement. It uses ARKit planes, then estimated planes. On LiDAR devices ARKit uses depth for both |
| Planes and their ARKit class | The room outline, walls and furniture in [xrRoom.ts](../../src/lib/xrRoom.ts) |
| Anchors | The locked placement follows ARKit's corrections |

Camera images and depth stay on the native side. These are not available yet:

- The scene mesh ([world-model.md](../../docs/world-model.md)).
- The camera image for the tape check. The page shows the by-eye message instead.

## Build

You need a Mac with Xcode 16 or later and [XcodeGen](https://github.com/yonaskolb/XcodeGen).

```sh
cd native/clip
xcodegen generate
open RetwinWeb.xcodeproj
```

Set your team on both targets. The bundle IDs are `app.retwin` and `app.retwin.Clip`. Both IDs need the Associated Domains capability.

Release builds open https://retwin.app. Debug builds open the development server on your Mac, at the address in `project.yml` (Debug: `RETWIN_ORIGIN`, `RETWIN_HOST`). Use your Mac's Bonjour name, in lowercase, from System Settings → General → Sharing → Local hostname. A network address changes with the network. Then run `xcodegen generate` again. At the repository root, start the server:

```sh
npm run dev:phone
```

It serves HTTPS on port 5179 with a certificate made on your Mac. Only Debug builds trust it. Plain http does not work: on a network address the page is not a secure context, and the plan link needs Web Crypto.

## Test the App Clip before the App Store

Run the RetwinClip scheme on an iPhone. The scheme gives the App Clip the invocation `https://retwin.app/c/?camera=example` (`_XCAppClipURL`). The development server makes the example room's camera link from it, and the App Clip opens straight into the camera. For your own plan, replace `?camera=example` with `?camera` and the `#receive=…` fragment of the plan's phone code link.

To test an invocation from a code:

1. On the iPhone, open Settings → Developer → Local Experiences → Register Local Experience. Enter the URL prefix `https://retwin.app/c/` and the bundle ID `app.retwin.Clip`.
2. On a computer, make a phone code for a layout. Scan it with the iPhone camera.

A Debug build loads the same path, query and fragment from the development server.

## Release

1. In App Store Connect, create the app `app.retwin` with its App Clip. Add an advanced App Clip experience for `https://retwin.app/c/`. The product page header is [`app-store-header.png`](app-store-header.png) (3840 × 1646, PNG only). For both the default and the advanced experience, use the header image [`app-clip-card.jpg`](app-clip-card.jpg) (1800 × 1200, no transparency), the subtitle *Place your layout in the room* and the action **Open**. The image matches the page under the card, `/c/` (`clipPage` in `vite.config.ts`): the example exhibit standing in the tape outline that the page draws.
2. Set the repository variable `RETWIN_APP_CLIP` to `{"team":"TEAM_ID","appStoreId":"APP_STORE_ID"}`. The site build then adds:
   - `/c/`, the page with the App Clip card.
   - `/.well-known/apple-app-site-association`.
   - Phone codes that open `/c/`. Android phones continue from `/c/` to the site.
3. The accounts Worker lists both apps in `APPLE_APP_IDS` (`fulfillment/accounts/wrangler.toml`, team `S74572Q65M`). Sign-in uses Apple's web authentication sheet and returns to `https://accounts.retwin.app/callback`. Google and Apple do not allow sign-in inside an app's web view.

## Check on a device

- The phone code keeps the plan in the URL fragment. Confirm that the App Clip receives the fragment.
- The page draws one frame after ARKit. Look for lag between the camera image and the tape lines when you move fast.
- Confirm that sign-in works in the App Clip, not only in the app.
- Xcode's console logs each camera step (category `camera`): the page's start message, or the origin of a refused one, the first ARKit frame that reaches the page, and any ARKit error. In Debug builds, Safari's Web Inspector shows the page.
