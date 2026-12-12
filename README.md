# retwin

Turn a 3D file into a full-scale tape plan. Place it in a room, check the work and return the measurements to the plan’s author.

Use the local build below for the latest changes. The [public site](https://retwin.app/) may run a different revision.

Before using a layout on site, read the [never events and stop rules](docs/never-events.md). Verify marks independently before any irreversible work. A passing record covers only the sampled points.

## From scan to tape

Start a layout on a computer or phone. Use **Try an example** to run a small room through the same pipeline without a file.

1. **Scan** — Open a GLB, glTF, OBJ or a ZIP containing one GLB. Include companion files. Use metres with Y up. Retwin estimates the floor, ranks wall references and [fits circular features at the scale of the model](docs/automatic-sources.md). A known dimension can correct scale when you can identify that exact edge.
2. **Tape** — Select a 3D roll, rotate it and, if available, enter the measured width. One stock sets the wall and layout widths.
3. **Review** — Orbit the floor-aligned 3D scan or switch to the floor plan. Select a line in either view. Exclude unwanted furniture and duplicate edges. You can exclude lines shorter than 1 ft as a group, inspect them and restore them. A short return may be part of the job.
4. **Set heights** — The shop height places the wall reference in the destination. For a rim, enter a separate plumb measurement from the original floor under **Scale, floor and cut**. Changing this or the cut height retraces the actual mesh. **Undo cut** restores your last section and line selection. The 3D cutaway shows tape through surfaces and aligns the floors for inspection. Manual alignment stays under Advanced settings.
5. **Plan** — Tap a run and move the slider to read its offsets from the wall centre. Choose the tape side to follow the edge. Use **Measure** to span two points. The readout identifies free taps and points snapped to a corner, centre or line. Distances are in the plane of the floor. **Field sheet** prints a numbered plan, wall elevation, run schedule and check log. Recorded checks add pages. Verify dimensions independently before relying on them.
6. **Send plan** — Save and open the plan. On a computer, choose **Send plan** and transfer the file to the phone. The QR opens the site. The file carries the geometry, stock and tape sides. Meshes stay on the original device. You can also plan and place on one phone.
7. **Place in room** — Start without prints. Preview the floor at full size on a supported phone. Mark A and B the stated distance apart, then locate each point with a tape measure. Check a long span before laying tape. See the [placement guide](docs/registration.md) for camera options and accuracy tests.
8. **Advanced · Printed tags** — For a repeatable reference, survey four to eight prints from three positions or enter measured positions. Check the longest span and a separate far mark. Calibrate in Field and tap a white ring to enter the measured miss. Use **Return field report** under Save on an imported field job.

**Check a known model.** In Scan → Advanced settings select **Check a reference model**. The [reference room](docs/reference-room.md) tests a 120 × 96 inch room, a tapered block and a separate source floor height. Review can also correct a uniformly scaled file using the known diameter of a detected circular face. Leave the field blank for an unknown edge.

A layout line's colour estimates registration uncertainty at that location. It cannot validate scan scale, picked points, floor level, placement of the physical key or manual tape placement. Verify these in the room with the [shop test](docs/shop-test.md). See [field service](docs/field-service.md) for the proposed paid model and shared-account launch checks.

The browser planner stores work locally. Save a backup before clearing browser storage. A plan or report contains spatial information. Share it only with its intended recipients. The [iOS](native/ios/README.md) and [Android](native/android/README.md) companions are development builds for tracked placement. They return ungraded observations.

## How keying works

Advanced printed floor placement combines measured squares across views. The [registration guide](docs/registration.md) describes the weighting model, AR corner matching and limits. The browser also supports a shared wall and the following camera techniques.

- **Tags.** Printed ArUco MIP 36h12 markers (vendored [js-aruco2](https://github.com/damianofalcioni/js-aruco2), MIT) give a coarse lock and identity.
- **Icons.** [IBM Carbon](https://github.com/carbon-design-system/carbon/tree/main/packages/icons) 32-unit icons, vendored as path data in `src/app/icons.tsx` (Apache-2.0). Status uses shape as well as colour, per ISA-101.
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

The wall ranker selected the intended wall in 489 of 500 held-out synthetic rooms. A multi-feature geometry rule selected 478. Under stronger occlusion the circular surface ranker selected the intended surface in 428 of 500 simulated scenes. These are selection results. The two cave scans produce floor-to-centre estimates 23.93 mm apart in the [automatic workflow](docs/automatic-sources.md). Measure the source height separately.

Run `npm run train -- --verify` for the rankers and `npm run train:registration -- --verify` for the observation weights. Use `npm run test:registration` for the native matcher and [browser acceptance](docs/registration.md) for the offline round trip. The [model card](docs/model-card.md) documents labels, splits, baselines, known failure cases, real scan tests and the field protocol.

## Sessions and Eclipse Ditto

Sessions are stored as [Eclipse Ditto](https://eclipse.dev/ditto/)-shaped Things (`thingId`, `policyId`, `attributes`, `features`). They can sync to a Ditto server later without conversion. Today they live in IndexedDB. Export in Save writes the full Thing as JSON. **Send plan** writes a separate file with fresh camera settings, start tags and no prior checks or local blob IDs. **Return field report** carries the field observations and revision history. All three contain spatial information. Mesh files stay on the original device.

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

The UI follows ISA-101 high-performance HMI principles:
- the keyed view is the whole window; guided setup has three pages, advanced tools open on demand and diagnostics sit behind the status plate
- neutral greys for structure
- colour only for status (lock state and the accuracy grade)
- sentence case
- IBM Plex Sans for words, Plex Mono only for measured values

Goal and acceptance criteria: [docs/GOAL.md](docs/GOAL.md).
