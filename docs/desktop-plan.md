# Desktop app plan (Tauri 2)

The browser planner and phone handoff are implemented. See [field service](field-service.md) for the current product and licensing proposal. The native desktop shell below remains a plan. Mapped file by file from dmosh (cbassuarez/dmosh, the files on `main` as of 2026-12-11), which ships the same way: Vite + React front end, Tauri 2 shell, signed installers built by GitHub Actions, and an updater feed from GitHub Releases. The planning and review companion remains free in the proposed model.

## What the desktop app is for

A laptop or desktop has no phone camera on the end of your arm. The web app on the phone is still the tool for keying a hand-held view. The desktop app is for the jobs a phone does badly:

1. **A fixed rig with a depth sensor.** A RealSense, Orbbec, Azure Kinect, Livox or Ouster on a tripod or cart, with its colour camera as the camera. Free mode then gets depth for every corner and does not need you to walk to measure distances. The browser can only reach these sensors through a bridge (foxglove_bridge, see [freecam-field-test.md](freecam-field-test.md)). The desktop app talks to their SDKs directly.
2. **Planning and review.** Load full-resolution scans (hundreds of MB) with native file dialogs and a desktop GPU. Lay out lines in the Plan view, print tag sheets, and review the checks that the crew logged on the phone (session `.retwin` files).
3. **The shop laptop with no network.** Installed, signed and updated from GitHub Releases, with no browser storage limits (sessions and scans are files on disk, not IndexedDB).

A USB webcam works too (the same `getUserMedia` path as the web app), but a webcam on a laptop lid is not a keying camera. The plan does not optimise for it.

## File by file

| dmosh | retwin | Change |
|---|---|---|
| `Cargo.toml` (workspace: `crates/dmosh-core`, `crates/licctl`, `src-tauri`) | `Cargo.toml` (workspace: `src-tauri`, later `crates/retwin-depth`) | No licence tool. The depth crate is its own member so it builds and tests without Tauri |
| `src-tauri/Cargo.toml` | same path | `tauri 2`, `tauri-plugin-dialog`, `tauri-plugin-opener`, `serde`. Feature `licensed` becomes `release` (updater, process, single-instance only; no `ed25519-dalek`, no `base64`). Feature `depth` adds `retwin-depth`. No `objc2` (no dock tile) |
| `src-tauri/build.rs` | same | Same capability switch, keyed on `CARGO_FEATURE_RELEASE`: source builds load `capabilities/default.json` only |
| `src-tauri/src/main.rs` | same | `retwin_lib::run()` |
| `src-tauri/src/lib.rs` | same | Keep the builder shape, menu, `write_file`, `form_factor`, `updater_enabled`. Remove `mosh`, `stage_source`, `release_source`, `cancel_mosh`, `configure_ffmpeg` (no ffmpeg), `license_status`, `activate`. Add `read_file` (scan bytes from a dialog path, streamed), `depth_list`, `depth_start`, `depth_stop` (feature `depth`, below), and on Linux the camera permission handler (below) |
| `src-tauri/src/license.rs` | none | Left out. Comes back with Stripe |
| `src-tauri/src/form_factor.rs` | copy | Unchanged: laptop or desktop decides the default layout (dock vs side panel) |
| `src-tauri/src/dock_icon.rs`, `scripts/prepare-dock-plugin.mjs`, dock tile plugin | none | dmosh-specific animation |
| `src-tauri/Info.plist` (`NSDockTilePlugIn`) | same path | Replace with `NSCameraUsageDescription` ("retwin uses the camera to align the twin to the room"). Without it macOS refuses camera access |
| `src-tauri/capabilities/default.json` | same | `core:default`, `dialog:default`, `opener:default` |
| `src-tauri/capabilities/updater.json` | same | Unchanged (`updater:default`, `process:allow-restart`) |
| `src-tauri/tauri.conf.json` | same | `productName` retwin, `identifier` com.cbassuarez.retwin, `beforeBuildCommand` `npm run build`, no `externalBin`, no `beforeBundleCommand`. Set a CSP instead of `null`: `default-src 'self'; connect-src 'self' ipc: http://ipc.localhost ws: wss:` (ws for a Foxglove bridge); `worker-src 'self' blob:`; `img-src 'self' blob: data:`. Updater endpoint `https://github.com/cbassuarez/retwin/releases/latest/download/latest.json` and a new minisign public key |
| `src-tauri/tauri.release.conf.json` | same | Unchanged (`createUpdaterArtifacts: true`) |
| `scripts/tauri-build-checked.mjs` | same | Same checks of the built bundle; drop the ffmpeg sidecar check |
| `.github/workflows/release.yml` | same | Same plan / build matrix (macos-15, windows, ubuntu-22.04) / verify-then-publish jobs, the same pinned `tauri-action`, the same Apple signing and notarization secrets and `TAURI_SIGNING_PRIVATE_KEY`. Remove "Fetch ffmpeg sidecar". `args: --features release,depth --config src-tauri/tauri.release.conf.json -- --locked`. Linux job adds `libgstreamer-plugins-good1.0` / pipewire for camera capture |
| `.github/workflows/publish-release.yml` | same | Unchanged |
| `.github/workflows/ci.yml` | add a `desktop` job | `cargo test --workspace --locked` and `cargo check -p retwin` beside the existing Pages build |
| `docs/desktop-releases.md` | same | Same release steps: tag `v0.1.0`, signing setup, installed-build acceptance |
| `src/mosh/tauriBackend.ts` | `src/lib/platform.ts` | One switch on `__TAURI_INTERNALS__`: save and open through `invoke('write_file' / 'read_file')` and the dialog plugin, depth through a Tauri `Channel` instead of `FoxgloveDepth`. Everything else stays shared |
| `playwright.config.ts` | add | Desktop smoke test against `tauri dev`, as dmosh does |
| `THIRD_PARTY_LICENSES.md` | add | three.js, React, IBM Plex (OFL), Carbon icons (Apache 2.0), js-aruco2, and the sensor SDKs |

The web app does not change shape: `vite.config.ts` keeps `base: './'`. The service worker does not register in the desktop app (its files are already local): `main.tsx` checks `__TAURI_INTERNALS__` first.

## Native depth sensors (feature `depth`)

The free camera already takes a `DepthSampler` (depth along the optical axis at a pixel, with a 1-sigma error). The web app fills it from a Foxglove bridge. The desktop app fills it from Rust.

- `crates/retwin-depth`: a trait `DepthSource { fn list() -> Vec<Device>; fn start(&mut self, on_frame: impl FnMut(DepthFrame)); fn stop(&mut self) }`. `DepthFrame` is the same as the web `DepthImage`: width, height, `f32` metres, time, and the sensor's noise class.
- Drivers, each behind its own Cargo feature so a build without the SDK still compiles:
  - Intel RealSense: `realsense-rust` (librealsense2), depth aligned to colour (`rs2::align`).
  - Orbbec: OrbbecSDK v2 C API through `bindgen`, `D2C` alignment on.
  - Livox and Ouster LiDAR: their UDP packet formats are published; parse them in Rust (no C++ SDK in the app). A LiDAR has its own frame, so it needs the camera-to-LiDAR transform: calibrate it with retwin's own tags on a board seen by both (corners in the camera, the board plane and edges in the LiDAR intensity image). Until that calibration exists, LiDAR stays off.
- To the webview: `depth_start` returns frames on a `tauri::ipc::Channel` as raw bytes (no JSON), and the front end hands them to the key worker exactly as `FieldStage` does with Foxglove frames today.
- Check, before shipping each driver: the synthetic walk with `FREE_DEPTH=1` (`src/lib/freecam.walk.test.ts`) passes, and one recorded walk per sensor (same sheet as the iPhone recording) shows depth landmarks within the stated noise against a tape-measured wall.

## Camera permission in each webview

`getUserMedia` needs a secure context. Tauri serves the app from `tauri://localhost` (macOS, Linux) and `http://tauri.localhost` (Windows); Chromium treats `*.localhost` as secure. The three webviews then differ:

- **macOS (WKWebView).** The OS asks once per app (TCC), with the text from `NSCameraUsageDescription`. Hardened runtime builds (required for notarization) need the `com.apple.security.device.camera` entitlement, or `navigator.mediaDevices` is undefined. WKWebView can also ask per page; wry has changed whether it grants that itself between versions ([wry issue on double prompts](https://github-redirect.dependabot.com/tauri-apps/wry/issues/1195), [tauri#2338](https://github.com/tauri-apps/tauri/issues/2338)). Check on a signed build of the exact wry version: one prompt at first use, none after.
- **Windows (WebView2).** WebView2 raises `PermissionRequested`; with no handler it shows its own prompt and remembers the answer per origin. Windows Settings → Privacy → Camera → "Let desktop apps access your camera" must be on, or the request fails with no prompt. Optional: handle `PermissionRequested` in `lib.rs` to allow the camera for the app's own origin only.
- **Linux (WebKitGTK).** Media capture is off by default and nothing asks the user: `WebKitSettings` `enable-media-stream` must be set to true, and the app must handle `permission-request` (a `WebKitUserMediaPermissionRequest`) or WebKit denies it silently ([tauri discussion #8426](https://github.com/tauri-apps/tauri/discussions/8426)). Do both in `lib.rs` through `with_webview`, allow the camera only (not the microphone), and show the app's own consent text before the first allow. Capture needs GStreamer (`gst-plugins-good`) and, on Wayland, PipeWire and the camera portal. Some distribution WebKitGTK builds sandbox capture with bubblewrap; test on Ubuntu 22.04 and Fedora.

A depth sensor through `retwin-depth` does not use the webview's camera permission at all (the SDK opens the device), but its colour stream still arrives through `getUserMedia` as a UVC camera.

## Order of work

1. Shell: `src-tauri` from the table, unsigned `tauri dev` on all three OSes, camera permission per the section above.
2. `platform.ts`: files on disk, service worker off.
3. CI job and the release workflow with signing; first tag `v0.1.0` as a draft release.
4. `retwin-depth` with RealSense first (aligned depth, most common), then Orbbec, then LiDAR after the calibration.
5. If the desktop build offers paid field operation, verify only Retwin licenses. Follow the shared-account safeguards in the field service plan.
