# retwin on iPhone: App Clip and app

Safari on iPhone has no WebXR, so it cannot run the camera. The App Clip is the camera path on iPhone. It opens from the phone code without an install. Apple requires a full app around an App Clip. Here that app is the same web view, and it looks like the Home Screen app.

Both open https://retwin.app in a web view. While the page runs the camera, ARKit runs under the page:

- [XRBridge.swift](Shared/XRBridge.swift) sends each ARKit frame to the page.
- [nativeXR.ts](../../src/lib/nativeXR.ts) gives that frame to the camera code as WebXR. The camera code is the same one that runs in Chrome on Android.

There is no third-party code.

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

## Test the App Clip before the App Store

1. Run the RetwinClip scheme on an iPhone.
2. On the iPhone, open Settings → Developer → Local Experiences → Register Local Experience. Enter the URL prefix `https://retwin.app/c/` and the bundle ID `app.retwin.Clip`.
3. On a computer, make a phone code for a layout. Scan it with the iPhone camera.

To test against a dev server on your network, build with `RETWIN_ORIGIN=http://NAME.local:5179/ RETWIN_HOST=NAME.local`.

## Release

1. In App Store Connect, create the app `app.retwin` with its App Clip. Add an advanced App Clip experience for `https://retwin.app/c/`.
2. Set the repository variable `RETWIN_APP_CLIP` to `{"team":"TEAM_ID","appStoreId":"APP_STORE_ID"}`. The site build then adds:
   - `/c/`, the page with the App Clip card.
   - `/.well-known/apple-app-site-association`.
   - Phone codes that open `/c/`. Android phones continue from `/c/` to the site.
3. In the accounts Worker, set `APPLE_APP_IDS` to `TEAM_ID.app.retwin,TEAM_ID.app.retwin.Clip`. Sign-in uses Apple's web authentication sheet and returns to `https://accounts.retwin.app/callback`. Google and Apple do not allow sign-in inside an app's web view.

## Check on a device

- The phone code keeps the plan in the URL fragment. Confirm that the App Clip receives the fragment.
- The page draws one frame after ARKit. Look for lag between the camera image and the tape lines when you move fast.
- Confirm that sign-in works in the App Clip, not only in the app.
