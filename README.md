# retwin

Turn a 3D file into a full-scale tape plan. Place it in a room, check the work and return the measurements to the plan’s author.

Use the local build below for the latest changes. The [public site](https://retwin.app/) may run a different revision.

Before using a layout on site, read the [never events and stop rules](docs/never-events.md). Verify marks independently before any irreversible work. A passing record covers only the sampled points.

## From scan to tape

On a phone, open a GLB, glTF, OBJ or ZIP containing one GLB. Include companion files. **Try an example** opens a small exhibit you can place on the grid. On a phone, match your tape first. On a computer the example opens in a simulated room. The app [estimates the floor and traces the tape](docs/automatic-sources.md) in the background. You only have to choose a reference when the options change the outline. Retwin asks about scale if a file lacks units.

**Choose tape** lets you match the roll, width and color. **Open camera** starts placement in a supported browser. Tap the roll in the camera view to change tape before or after **Lock position**. The model stays in place. If your camera does not support this mode, choose **Use Retwin Field** and open the file in the [iOS](native/ios/README.md) or [Android](native/android/README.md) development app. Look around and pause over clear floor. Drag to suggest a position and turn with two fingers. At 1:1 scale the twin snaps to the 25 cm floor grid or an observed wall. Check the fit, confirm the position and follow a run. Look back at the real tape from another angle. [Verify critical positions against independent marks](docs/registration.md).

On a computer choose **Send to phone**, match your tape and select **Show QR code**. Scan the code and compare the reference on both screens before opening the layout. Anyone with the code or link can open a copy. If the plan is too large, use **Download plan** and **Import session** on the phone. The layout includes paths, tape colors, widths and sides. The source mesh stays on the original device. An amber edge in the source view means the trace needs attention. Apple Quick Look is available under **Advanced · Unlocked preview** for visual review only. It allows free motion and cannot check walls.

### Optional tools

- Tap a line on the twin to change the tape side or leave it out. Tap the roll to rotate or replace it, or scan a label. Confirm a suggested match. Retwin remembers your last roll on this device.
- **Check scan dimensions** compares three distances measured in the original room. [**Adjust scale using A–B**](docs/phone-lidar.md#adjust-the-model-scale) uses A–B alone to adjust the model by up to 5%. Both other distances must agree within 6.35 mm after scaling. The original file stays unchanged. The adjusted plan remains **preview only**. Check another length and the floor before taping.
- **Import → Advanced settings → Check a reference model** opens the [120 × 96 inch reference room](docs/reference-room.md). Use **Trace the base** to compare the inferred tapered base with the original section. Only correct scale from a known length on that exact physical edge.
- In the workspace, **Settings → Advanced → Floor plan** opens the drawing with offsets, snapped measurements and a run schedule. Choose **Field sheet** to print it. The drawing is optional for camera placement.
- In the workspace, **Settings → Advanced → Placement tools** opens manual measurements and printed references. To return to a measured location, survey four to eight prints and check held-out marks. See the [shop test](docs/shop-test.md) and [registration guide](docs/registration.md). An imported job can return a field report for review. See [field service](docs/field-service.md) for commercial plans.

The browser planner stores work locally by default. Save a backup before clearing browser storage. A plan or report contains spatial information. Share it only with its intended recipients. The [iOS](native/ios/README.md) and [Android](native/android/README.md) companions are development builds for tracked placement. They return ungraded observations.

In builds with accounts enabled, paid Field operators can sign in through Auth0 with Google or an email and password. Use the verified operator email and sign in with both methods to link them. **Save a copy** sends the [portable layout](src/lib/accountPlan.ts), design name and tape settings to Cloudflare D1. Original scans, camera images and notes stay local. **Saved designs** lets you open a local copy, download it or delete the account copy. Edits never sync automatically.

## How keying works

Advanced printed floor placement combines measured squares across views. The [registration guide](docs/registration.md) describes the weighting model, AR corner matching and limits. The browser also supports a shared wall and the following camera techniques.

- **Tags.** Printed ArUco MIP 36h12 markers (vendored [js-aruco2](https://github.com/damianofalcioni/js-aruco2), MIT) give a coarse lock and identity.
- **Icons.** [IBM Carbon](https://github.com/carbon-design-system/carbon/tree/main/packages/icons) 32-unit icons, vendored as path data in `src/app/icons.tsx` (Apache-2.0). Status uses shape as well as color, per ISA-101.
  - Corners are refined to sub-pixel accuracy.
  - Every detection is re-read cell by cell, to reject false detections.
- **Tape edges.** The taped key shape gives the long-baseline accuracy. The model predicts where each tape edge should be; the image is searched along the edge normal.
- **Solve.**
  - A Huber-robust Levenberg–Marquardt pose fit.
  - Gravity from the phone's motion sensors removes the planar flip and sets a circle's clocking.
  - A held-out recheck catches bumped tags and bad locks.
  - The pose covariance propagates to a 95% error radius at every point of every tape line, including focal-length and key-shape uncertainty.
- **Survey.** Tags you add (on the floor near the work) join the map in key coordinates once they've been seen from enough distinct viewpoints. Better coverage can reduce uncertainty at distant lines.
- **Self-calibration.** The focal length is estimated from the key itself while you walk around it. No checkerboard is needed.
- **Twin side.**
  - Learned rankers order wall spans and planes. Circle fitting uses RANSAC, radial boundary samples and gradient Hough votes. Physical support, orientation and diameter determine eligibility.
  - The Twin panel shows the geometric fit terms. The network scores only order candidates.
  - Sections of the keyed twin become tape lines.

## Accuracy evidence

These are reference results for the original shared-wall tests. The real scans require local files. See [automatic source tests](docs/automatic-sources.md) and [registration tests](docs/registration.md) for the independent placement workflow.

| Check | Result |
|---|---|
| Predicted 95% radius contains the true error (Monte Carlo on rendered ground truth) | 95.3% single frame (1 ft square) · 91.8% settled · 94.6% MBA bezel · 99.3% first lock from a hand-placed tag (target 90–98%) |
| Median floor-line error at 8 ft | 0.087 in keyed to the 84 in bezel · 0.28–0.41 in keyed to a 1 ft square alone (add floor tags) |
| Focal self-calibration from a 4% wrong focal length | within 2σ in 4/4 runs, σ 0.7–0.9% |
| Bezel found on the real MBA scans (local only, scans not in the repo) | Ø 84.05 / 83.99 / 84.14 in, within 1% of 84 in |

The field half is [docs/shop-test.md](docs/shop-test.md): held-out tape checks on a real wall. The app keeps a trust factor learned from those checks. When reality misses by more than predicted, every band widens to match.

## Limits

- **Camera options.** AR previews are ungraded. Quick Look displays the exported model on supported Apple devices. WebXR requires a secure context, floor hit tests and DOM overlay support. The browser tag tracker uses the camera and optional motion sensors. Keep the key or surveyed tags in view.
- **Lighting and blur.** In glare, very low light or motion blur the app reports Searching rather than guessing.
- **Tag size.** Print at 100% and measure the black square. A tag printed 2% small puts a 2% scale error into the seed lock until the tape edges take over.
- **Focal length.** Until self-calibration converges, the camera's field of view is assumed (±2%) and the bands are wider.
- **Large scans.** A 50 MB OBJ can strain a phone. Decimate to a .glb for field use.

## Model training and validation

Two small neural networks trained here rank straight wall references and surfaces that may contain a rim. Inference runs locally. Geometry determines the transform, tape lines and camera error. The models never set a measurement or a tolerance.

The wall ranker selected the intended wall in 489 of 500 held-out synthetic rooms. A multi-feature geometry rule selected 478. Under stronger occlusion the circular surface ranker selected the intended surface in 428 of 500 simulated scenes. These are selection results. The two cave scans produce floor-to-center estimates 15.56 mm apart in the [automatic workflow](docs/automatic-sources.md). Use [independent measurements](docs/phone-lidar.md) to check the source height and outline.

Run `npm run train -- --verify` for the rankers and `npm run train:registration -- --verify` for the observation weights. Use `npm run test:registration` for the native matcher and [browser acceptance](docs/registration.md) for the offline round trip. The [model card](docs/model-card.md) documents labels, splits, baselines, known failure cases, real scan tests and the field protocol.

## Sessions and Eclipse Ditto

Sessions are stored as [Eclipse Ditto](https://eclipse.dev/ditto/)-shaped Things (`thingId`, `policyId`, `attributes`, `features`). They can sync to a Ditto server later without conversion. Today they live in IndexedDB. Export in Save writes the full Thing as JSON. **Send to phone** prepares a separate copy with fresh camera settings, start tags and no prior checks or local blob IDs. **Return field report** carries the field observations and revision history. All three contain spatial information. Mesh files stay on the original device.

## Develop

```sh
npm ci             # Node 24 and npm 11 in CI. With npm 10, use npm ci --legacy-peer-deps
npm run dev        # http://localhost:5173
npx vitest run     # accuracy checks (the Monte Carlo suite takes a few minutes)
npm run build
```

The camera needs HTTPS on a phone. GitHub Pages provides it; for local phone testing use `vite --host` behind an HTTPS tunnel.

Real-scan tests read triangle samples from `local-twins/` (gitignored). The repo never contains scans, meshes or photos.

## Design

The interface uses [US English](docs/writing.md). New plans use regional measurement preferences. A saved plan keeps its units when someone opens it on another device. See the [localization priorities](docs/localization.md).

The UI follows ISA-101 high-performance HMI principles:
- the keyed view is the whole window; guided setup has three pages, advanced tools open on demand and diagnostics sit behind the status plate
- neutral grays for structure
- color only for status (lock state and the accuracy grade)
- sentence case
- IBM Plex Sans for words, Plex Mono only for measured values

Goal and acceptance criteria: [docs/GOAL.md](docs/GOAL.md).
