# retwin

Key a scanned digital twin into another physical space, then tape it out, with honest accuracy on every line.

Open it: **[retwin.app](https://retwin.app/)** (works offline after the first load).

You have a scan of a space (say, an aquarium exhibit cave) and want to mock it up somewhere else (say, the shop). retwin does three things:
1. It finds a feature the scan and the new space share, like an 84 in bezel ring.
2. It locks a phone camera to that feature.
3. It draws the twin's walls as tape lines on the shop floor.

Each line is coloured by its measured 95% error: green is inside your budget, yellow is close, red is out. Green should mean green.

It runs in the browser (iPhone Safari included), entirely on the device. Scans stay in the browser's own storage and are never uploaded.

## How keying works

iOS Safari has no WebXR, so retwin cannot use ARKit from the web. Registration is vision-only, and everything it claims is measured:

- **Tags.** Printed ArUco MIP 36h12 markers (vendored [js-aruco2](https://github.com/damianofalcioni/js-aruco2), MIT) give a coarse lock and identity.
- **Icons.** [IBM Carbon](https://github.com/carbon-design-system/carbon/tree/main/packages/icons) 32-unit icons, vendored as path data in `src/app/icons.tsx` (Apache-2.0). Status uses shape as well as colour, per ISA-101.
  - Corners are refined to sub-pixel accuracy.
  - Every detection is re-read cell by cell, so taped shapes and picture frames never pass as tags.
- **Tape edges.** The taped key shape gives the long-baseline accuracy. The model predicts where each tape edge should be; the image is searched along the edge normal.
- **Solve.**
  - A Huber-robust Levenberg–Marquardt pose fit.
  - Gravity from the phone's motion sensors removes the planar flip and sets a circle's clocking.
  - A held-out recheck catches bumped tags and bad locks.
  - The pose covariance propagates to a 95% error radius at every point of every tape line, including focal-length and key-shape uncertainty.
- **Survey.** Tags you add (on the floor near the work) join the map in key coordinates once they've been seen from enough distinct viewpoints. Distant lines stay green that way.
- **Self-calibration.** The focal length is estimated from the key itself while you walk around it. No checkerboard is needed.
- **Twin side.**
  - The scan's feature is found by a transparent weighted model: plane RANSAC, then a Hough circle at the profile's expected size, scored on size, rim coverage, fit residual, orientation and baseline.
  - Every term is shown, so you can see why a candidate ranks where it does.
  - Sections of the keyed twin become tape lines.

## Accuracy evidence

These are automated and run on every deploy (`npx vitest run`):

| Check | Result |
|---|---|
| Predicted 95% radius contains the true error (Monte Carlo on rendered ground truth) | 95.3% single frame (1 ft square) · 91.8% settled · 94.6% MBA bezel · 99.3% first lock from a hand-placed tag (target 90–98%) |
| Median floor-line error at 8 ft | 0.087 in keyed to the 84 in bezel · 0.28–0.41 in keyed to a 1 ft square alone (add floor tags) |
| Focal self-calibration from a 4% wrong focal length | within 2σ in 4/4 runs, σ 0.7–0.9% |
| Bezel found on the real MBA scans (local only, scans not in the repo) | Ø 83.5 / 84.0 / 84.0 in, within 1% of 84 in |

The field half is [docs/shop-test.md](docs/shop-test.md): held-out tape checks on a real wall. The app keeps a trust factor learned from those checks. When reality misses by more than predicted, every band widens to match.

## Limits

- **No ARKit/LiDAR from the web.** Tracking is vision-only. Keep the key or a surveyed tag in view.
- **Lighting and blur.** In glare, very low light or motion blur the app reports Searching rather than guessing.
- **Tag size.** Print at 100% and measure the black square. A tag printed 2% small puts a 2% scale error into the seed lock until the tape edges take over.
- **Focal length.** Until self-calibration converges, the camera's field of view is assumed (±2%) and the bands are wider.
- **Large scans.** A 50 MB OBJ can strain a phone. Decimate to a .glb for field use.

## Machine learning: where it would and would not help

- **Not in the measurement path.** Registration is geometric and its error is measurable. A learned model would make the error bands unprovable.
- **Fine-tuning a detector** for registration features (bezels, door frames) needs labelled examples we don't have. The transparent weighted scorer does the job now and explains itself. If a library of keyed scans grows, those keyings become training labels.
- **MODNet** (people matting) is useful only for demo captures, to keep a person in front of the overlay.
- **FLUX / Black Forest Labs** is useful only for presentation renders of the mockup, never for anything measured.
- **Segment-anything models** (EfficientSAM via onnxruntime-web) could later offer tap-to-select for unusual key features.

## Sessions and Eclipse Ditto

Sessions are stored as [Eclipse Ditto](https://eclipse.dev/ditto/)-shaped Things (`thingId`, `policyId`, `attributes`, `features`). They can sync to a Ditto server later without conversion. Today they live in IndexedDB, and Export (step 5, Save) writes the Thing as JSON. Meshes are never part of a Thing.

## Develop

```sh
npm install
npm run dev        # http://localhost:5173
npx vitest run     # accuracy checks (the Monte Carlo suite takes a few minutes)
npm run build
```

The camera needs HTTPS on a phone. GitHub Pages provides it; for local phone testing use `vite --host` behind an HTTPS tunnel.

Real-scan tests read triangle samples from `local-twins/` (gitignored). The repo never contains scans, meshes or photos.

## Design

The UI follows ISA-101 high-performance HMI principles:
- the keyed view is the whole window; setup is a five-step flow that opens on demand, diagnostics sit behind the status plate
- neutral greys for structure
- colour only for status (lock state and the accuracy grade)
- sentence case
- IBM Plex Sans for words, Plex Mono only for measured values

Goal and acceptance criteria: [docs/GOAL.md](docs/GOAL.md).
