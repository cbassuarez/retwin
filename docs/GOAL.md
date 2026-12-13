# retwin: goal and acceptance criteria

The [never events and stop rules](never-events.md) apply to each workflow and release trial. Keep physical acceptance open until an independent field trial has passed.

## Current acceptance target

**Phone LiDAR** · A person with a phone scan should be able to tell which edges are usable, identify a scale or shape conflict and check the result before putting tape down. Preserve a direct route to camera preview. The [capture tests and field protocol](phone-lidar.md) separate repeatability, source accuracy and placement accuracy. Physical acceptance is open.

A first-time operator can take a plan to another room, place it at full scale and return independent measurements linked to the correct revision. The room may share no fixtures with the source. Wrong or ambiguous matches must lead to a new observation or an explicit placement choice. Verification of a design, acceptance of a placement and the measured tape result are separate decisions.

The [registration guide](registration.md) covers reproducible model, browser and native bridge checks. Software tests cover handoff, recovery and exclusion of stale checks. Real device tracking, installation and a timed trial against independently surveyed marks remain open. Keep the [commercial proposal](field-service.md) in free preview during these trials.

### Current field measurement criteria

The [field check](../src/lib/checks.ts) applies to independent measurements from the current job, setup, placement, calibration and check series. A pass covers only the locations checked. Corrections to the source and ungraded AR observations cannot earn a pass.

- Check every guide. On each surface, cover both outer fifths of each axis spanning at least 400 mm. Use at least five distinct floor locations if the plan includes floor work, otherwise five wall locations.
- Retwin [groups readings](../src/lib/session.ts) in the order recorded. Each location stays anchored at its first mark. A reading less than 100 mm from an anchor in 3D joins the first matching group, even across guides. At least 90% of locations must have every reading within its own original displayed 95% radius.
- At least one calibrated reading must qualify as green under both the original and current settings. It must be on the floor for floor work.
- **Every measured miss**, regardless of grade, must be within the tightest of the limit at capture, the current limit and 6.35 mm (¼ in). A wide predicted radius or a later zero cannot erase a miss.

## Original shared-wall trial

The original goal was for a first-time operator using an iPhone (Safari) and the in-app guide to key the MBA cave twin to the taped 84 in bezel and tape the cave footprint in under 30 minutes. That trial specified a maximum error of ¼ in on green lines. The current field criteria above apply to every measured miss, including in a repeat of this trial.

A criterion counts only when its check has run and passed. "Looks right" does not count.

Status:
- `[x]` passed
- `[ ]` open
- `[~]` built, but checkable only in the field or on a real iPhone

## A. Accuracy and honesty (the numbers must be true)

- [x] Predicted 95% radii contain the true error in 90–98% of simulated trials: single frame, settled, MBA bezel, and first lock from a seed tag. (`keying.mc.test.ts`, ideal camera)
- [x] Honest under a camera the solver does not model. The renderer adds lens distortion, an off-centre optical axis, rolling shutter, motion blur, 4:2:0 chroma and low light; frames go through the real pixel pipeline. Every graded frame must be covered ≥ 90%. (`keying.mismatch.mc.test.ts`) See section E for results and limits.
- [x] Optical centre and k1 are uncertainty terms, not assumptions: their effect on every surface point is propagated through the pose (the pose absorbs part of it on a planar key; the rest lands on the floor). Before this, a 3σ off-centre axis gave 9% coverage, silently.
- [x] The calibration walk estimates focal and optical centre from the stored views, and its claimed uncertainty covers the truth after every round. MBA ends at ≤ 0.23% focal and ≤ 1.5 px centre. (`intrinsics.test.ts`)
- [x] Sharp, not only honest: with the camera drawn from the engine's own prior, the 95th percentile of error ÷ radius is 0.65 (bars about 1.5× wider than needed; the test fails below 0.5).
- [x] Focal self-calibration recovers a 4% focal error within 2σ, with σ < 1%. (`focal.test.ts`)
- [x] The bezel finder gets Ø within 1% of 84 in on all three real scans. (`twinfit.scan.test.ts`, local only)
- [x] Taped shapes and other dark squares are never accepted as tags (strict bit re-read in `verifyTag`).
- [x] Surveyed tags land within 2 mm and 0.5° of truth, including an unknown floor tag. (`survey.test.ts`)
- [x] A wrong tape-edge reference (inside, centre or outside) is detected and flagged in ≥ 95% of trials: named right and flagged 36/36 across all six wrong pairs. (`keying.tape.mc.test.ts`)
- [x] [Taped key simulation](never-events.md#calibration-release-check) covers 93.98–97.91% of targets across the nine separate edge and survey conditions. Each must stay within 90–98% on the same 180 poses. Every 60-pose block also has a 90% safety floor. The wrong-edge alarm has its own test.
- [x] A printed tag's depth is right: median 0.68%, 95th percentile 2.1% for a 150 mm tag at 2.4–4.4 m seen obliquely. The closed-form estimate used before was 6.2% / 28% and made the band analysis misname the MBA's taped edge in 7 of 16 frames. (`pose.test.ts`)
- [x] Focal length is right in portrait and landscape. One stored field of view is defined across the long side. (`camera.test.ts`)
- [~] The [shop test](shop-test.md) requires a physical trial against the [current field measurement criteria](#current-field-measurement-criteria). Keep this open until the independent readings and stability results are recorded and reviewed.
- [x] Simulated 5-minute walk with an unknown camera: no frame says *locked* with green lines that are wrong. (`keying.soak.test.ts`, section E)
- [~] With the phone held still, line jitter is under 1 mm at the label. Lines are still green after 5 minutes of walking.
- [~] While the phone turns faster than 2.5°/s (gyro, or the camera's own pose without a gyro), lines go grey and ungraded: a rolling shutter moves them more than the error model covers. Simulated; the real readout is checked in the shop.
- Free mode (the room holds the alignment when the key leaves the view), on a synthetic 60 s walk: textured room, hand-held camera, lens covered 2 s, a turn in place onto an unmapped wall (`FREE_WALK=1`, `freecam.walk.test.ts`, labelled stand-in until the iPhone recordings in [freecam-field-test.md](freecam-field-test.md)):
  - [x] Tracked frames ≥ 90%: 90.2% (100% with a depth sensor).
  - [x] Relocalize ≤ 1 s after the lens is clear: 0.0 s (gyro-turned guess, 2-point RANSAC on position, 2° gyro gate).
  - [x] Drift ≤ 1% of path: 95th percentile 0.96%, median 0.40%; ATE 1.0 cm.
  - [ ] r95 coverage 90–98%: 100%. The error shown is wider than the true error (lines go grey sooner than needed). Not tuned down on one synthetic walk.
  - [ ] With depth (1 cm + 0.5% noise): drift 1.97% of path, over the target. Depth landmarks take the pose error of the frame they come from; parallax triangulation averages it.
  - [~] Key mode on the 1 ft tutorial key while the camera moves: single-frame yaw errors up to 4° against a reported 0.9° (found by the walk; the MBA profile Monte Carlo tests pass). Under investigation.

## B. Edge conditions (fail safe, say why, never silently wrong)

- [x] Camera denied, no HTTPS or no camera: a clear message that points to Photo.
- [~] Motion permission:
  - The app explains why it asks, offers "Not now", and a decline keeps keying running without gravity.
  - The IMU's sign is checked against the camera before it is trusted.
- [x] Planar flip ambiguity without gravity is flagged.
- [x] A bumped tag disagrees by more than 4σ, so it is flagged and ignored. One tap re-surveys it, from the warning or the tag map.
- [x] Wrong printed tag size: each surveyed tag gets a measured size, and a scale disagreement is flagged ("Tag 0 measures 145.7 mm, not 150.0 mm. Check the print scale." for a true 145.5 mm). (`survey.test.ts`)
- [~] Brief occlusion with the phone still: the last lock is held, faded, for at most 1 s ("Holding last lock"), then the app shows Searching. It never jumps to a wrong pose.
- [ ] Grazing views: edges are skipped and the error bands widen (lines fade). Covered by a test.
- [x] Portrait/landscape: gravity maps correctly in all four screen orientations. (`gravity.test.ts`)
- [~] A mid-session rotation resizes processing and re-keys.
- [~] Large scans and storage:
  - Large files show a size warning, with decimation advice on failure.
  - Heavy meshes get a notice.
  - A full or blocked IndexedDB gives a plain message and leaves nothing half-stored.
- [x] A scan with no feature match: pick the rim by hand in a 3D view. It uses the same least-squares circle fit and warns on poor spread or size mismatch. (Tried on the real front scan.)
- [x] Malformed session import gives a message, not a crash.
- [x] Persistent storage is requested and its state shown.
  - [x] An export reminder appears when storage is not persistent and there is unsaved work.
- [x] Switching units never changes geometry. Inputs show measurable precision (3 decimals at most). Until 2026-12-10 this was wrong for drafts: the floor-line draft, the measured check and the section height held display numbers, so switching units turned 24 in into 24 mm. They hold metres now. (`invariance.test.ts`, browser check)
- [x] Export → import is the identity, every field, and a second trip is byte-identical. Re-importing your own backup in the same browser keeps its scans (it used to detach them). (`invariance.test.ts`)
- [x] Turning the phone changes nothing: the same pixels rotated into portrait key to the same place (≤ 4% of the radius). (`invariance.test.ts`)
- [x] Twin keying is a rotation, never a mirror; a mirrored scan gives mirrored lines; Flip side is a 180° turn. (`twinfit.mirror.test.ts`)
- [x] Room side and scan floor come from the scan. A scan of only the wall face says it cannot tell the side. (`twin.keyframe.scan.test.ts`, local only)
- [~] Works offline in the shop after the first load: the build precaches the app shell (every chunk, worker, the CSS and the five Latin font files the first screen uses). Production builds only.

## C. UI and flow

- [x] Design intent is ISA-101 high-performance HMI:
  - colour only for status
  - sentence case
  - no decorative styling
  - mono type only for measured values
- [x] Display hierarchy:
  - The keyed view is the whole window.
  - Guided setup covers Scan, Tape and Review. The full tool sheet (Advanced, Twin, Lines, Check, Save) opens on demand. It sits right on desktop and at the bottom on a phone, where it can be lowered to watch the view.
  - Lock diagnostics sit behind the status plate.
  - Rarely used settings sit behind disclosures.
- [x] Text contrast meets WCAG AA (computed: lowest text pair 5.1:1). Touch targets are ≥ 44 px, and inputs are 16 px so iOS does not zoom. [~] One-handed use in portrait.
- [x] The status plate answers four questions: locked or not, how good, worst line, and what to do next. The next step has a one-tap button.
- [x] The guide is a modal. New layouts start with the scan. Manual references are under Advanced settings. The web entry is a splash with About, import and resume. Plan opens without starting the camera.
- [x] The camera builds the room. The default path (model, tape, camera) never opens a floor plan, a placement method or a printed sheet. Floor plan tools are Pro and stay off until the operator turns them on in Advanced. This covers the 2D drawing, the field sheet, manual placement (aim center, two marks, match shared walls) and printed floor tags. They are free in the preview. Independent checks and stops are never Pro. (`settings-navigation.mjs` checks that the tools are hidden before the switch, in every browser suite that opens them.)
- [~] The default world model comes from the device's own room capture: ARKit scene reconstruction with LiDAR, planes and depth without it. On iOS, phase 1 is written: `RoomModel.swift` keeps the LiDAR mesh as floor cells, blocking surfaces and walls, and `GridSnap` takes support from the floor plane or the mesh and blockers from every source. Its host tests in `native/ios/Tests/main.swift` pass on a Mac, and the app builds for a device. It is not field-checked yet. Android still keeps planes and depth samples. iPhone Safari has no access to this data. See [world-model.md](world-model.md).
- [x] Wall midpoint, proper rotation, closed contour, shop height, handoff and point checks have synthetic tests in `field.test.ts`. A physical check of each method is still required.
- [~] A static synthetic portrait view of the tutorial square without motion data alternates between two estimated attitudes from one angle. The motion gate withheld tape checks. Test other angles and a larger square before field acceptance.
- [x] Deciding how to key: three plain questions lead to a recommendation (taped or exact, which edge), applied in one tap.
- [x] The engine's live verdict on the edge actually taped (with the real tape width) is shown, with a one-tap fix.
- [x] Tape lanes:
  - They match the chosen tape stock's width (or a calipered width) and sit on the chosen side of each line.
  - The reference edge is solid and heat-graded; the far edge is dashed.
  - Grades downgrade immediately at a limit and need 10% headroom to recover.
- [x] Every control has an accessible name (audited in the browser). Focus moves into the step dialog and back to the control that opened it. Reduced motion is respected.

## D. Publishing

- [x] GitHub Pages deploy through Actions from the personal account, at [retwin.app](https://retwin.app/) (HTTPS enforced). No scans, meshes or photos in the repo (`.gitignore` [x]).
- [x] The README covers:
  - what it is
  - how keying works
  - its limits (no WebXR on iOS Safari, focal and tag-size assumptions)
  - the privacy model
  - ML notes (MODNet, FLUX, fine-tuning)
- [x] The shop test sheet ([shop-test.md](shop-test.md)) records the exact measurements to take and what counts as a pass.

## E. Evidence, 2026-12-10

How the accuracy claims were tested, and what came out. Failures are listed with the passes.

**Model mismatch** (`keying.mismatch.mc.test.ts`, 14 single-frame trials per case, real pixel pipeline). *Graded* = no flags, consistency < 2, and not turning faster than 3°/s. Pass: graded points covered ≥ 90%; realistic cases graded on ≥ 80% of frames.

| Case (MBA) | Graded covered | p95 err/r95 |
|---|---|---|
| Control, ideal camera | 100% | 0.24 |
| 4:2:0 chroma | 100% | 0.30 |
| Intrinsics drawn from prior | 100% | 0.78 |
| k1 −0.01 / +0.01 (2σ) | 100% / 100% | 0.45 / 0.41 |
| Axis +6, −6 px (1.6σ) | 100% | 0.89 |
| Hand tremor 2.4°/s: rolling shutter / blur | 100% / 100% | 0.61 / 0.23 |
| At the 2.5°/s grading limit, rolling shutter (28 trials) | 96% | 0.91 |
| Turning faster: 2.9°/s, 5.6°/s, 12°/s | not graded (lines grey) | — |
| LIMIT axis +12, −8 px (3σ): reported | 45% | 1.52 |

The grading limit was first 3°/s. At 2.9°/s rolling shutter came out at 89–93% coverage over three runs (p95 up to 1.50): a fail. It is now 2.5°/s, with grading resuming below 2.1°/s. The 22 ms readout is an assumption; a real iPhone's is measured by the shop sheet's turning check.

LIMIT cases are beyond the engine's prior for one frame: before the calibration walk, an optical axis 3σ off centre is overconfident on half its frames. The walk measures the centre to about 1 px (`intrinsics.test.ts`), which is why the shop sheet makes the walk mandatory.

**Mutation testing.** One fault at a time in a scratch copy; each must make a test fail.

| Fault | Caught by |
|---|---|
| Predicted error halved | `keying.mc` coverage |
| Predicted error doubled | `keying.mc` coverage ceiling (98%) |
| Optical-centre term dropped | `keying.mismatch` drawn-from-prior coverage |
| Pose absorption of intrinsics ignored | survived at first (bars only got wider); now caught by the sharpness check |
| Tape-edge offset sign flipped | survived at first (renderer and solver share the convention); now caught by `spec.test.ts` |
| Twin keying mirrored | `twinfit.mirror` |
| Room side inverted | `twinfit.mirror` |
| Floor taken as the highest level | `twin.keyframe.scan` (local) |
| Calibration claim not inflated by its step | `intrinsics` honesty |
| Lane on the wrong side of its line | `tape.test` |
| Grade hysteresis removed | survived at first (the soak never hovers at a threshold); now caught by `spec.test.ts` |
| Calibration not iterated (1 round instead of 6) | survives: equivalent. Its estimates matched 6 rounds to 0.02% at a quarter of the cost, so rounds are now 2. |

**Soak** (`keying.soak.test.ts`, unknown camera: focal +1.2%, centre (+3, −2) px; walk alternating moving and still). 1200 frames (5 minutes at about 4 processed frames per second), MBA: 737 locked frames, 0.1% of locked point-frames outside their own 95% radius, 0 green lies (worst green 0.109 in), flicker 0.40 grade changes per 10 still frames. Tutorial, same walk: 1196 locked frames, 0.0% outside, nothing graded green (the 1 ft square cannot promise ¼ in on the floor), no flicker.

**Full suite, final run:** 17 files, 104 tests, all passing.

**Real scans** (local only). Both cave scans use proper rotations with the room in front. The gallery scan lacks room-side evidence. Surface checks rejected an opposite-wall false match on scan 2. The automatic floor-to-center estimates are 1487.73 and 1503.29 mm. Measure this height plumb on the cave side. The [model card](model-card.md) also records an earlier experiment with a known diameter.

**Not checkable here**: WebKit (no Playwright build installed, none downloaded), a real iPhone's rolling-shutter readout and gyro noise, and everything marked [~]. See [shop-test.md](shop-test.md).
