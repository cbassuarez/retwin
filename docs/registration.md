# From a 3D file to a checked floor

Retwin keeps three decisions separate. Is the source dimensionally correct? Where should the design go in this room? How closely did the actual tape follow it? A good camera fit can help with the second decision. It cannot answer the other two by itself.

## Try one job

1. Open a 3D file or choose **Try an example**. Retwin [traces the outline](automatic-sources.md) automatically. Resolve conflicting edges or unknown units before opening the camera. Check an independent length for scale.
2. On a phone choose **Open camera** where supported. If the browser lacks tracked placement or cannot get camera access, choose **Use Retwin Field** and open the plan in the development app. On desktop choose **Send plan**. See [desktop files](desktop-files.md). The file carries the tape geometry without the original scan.
3. Look around the room. Pause over the floor and position the twin. Confirm the orientation and check for obstructions. Follow each tape run, then check the real tape from a different view. Tape recognition is a local observation. An error in the tracked frame can move every guide together.
4. Verify points that were kept out of the placement. Record the measured misses. A zero means a measured zero. Keep camera observations separate.
5. Use **Return field report** on the imported job. Compare revisions and measurements with the original. Retain both files if the plan changed.

## Choosing a placement

Aim at the intended location. Dragging and turning propose a position and heading. Retwin searches for a nearby fit on a fixed 25 cm grid or parallel to a nearby observed wall. Turns snap in 90° increments relative to the chosen reference. A wall snap targets an 80 mm gap from the outer tape envelope to the observed plane. Check the gap in person. The plan stays at full scale. Wall-only runs stay out of the floor preview.

- The [iOS](../native/ios/README.md) and [Android](../native/android/README.md) development apps request camera access after plan import. Scan enough floor to support the entire tape outline. An observed obstruction can rule out a position. When new observations conflict with a lock, guidance stops. Check your surroundings and reacquire the floor before continuing.
- On supported Apple browsers, **Advanced · Unlocked preview** opens Quick Look with scaling disabled on the link. This optional preview allows free movement. Its grid travels with the model. It cannot check room clearance. Choose **Tape only** to omit the local scene. Other viewers can resize downloads.
- In a secure browser with immersive AR, hit tests and an on-screen overlay, **Place here** locks the snapped pose. When available, mapped floor polygons must support the entire tape footprint. Observed walls and raised surfaces can block the layout. On devices with hit tests alone, the local grid extends two meters from a stable floor hit. Repeated hits can reveal a wall or a change in height. The grid shows spacing and the rest of the footprint can be unseen. Inspect it before marking. **Check tape** uses camera images when available. Otherwise compare by eye. A tracking interruption or reference-space change removes the overlay.
- For a measured baseline open **Placement tools → Advanced · Measure by hand**. Enable **Use two marks in AR** to show the single A ring and double B ring. The white stripe follows the tape center or chosen edge. The two marks are optional.
- **Mark the floor** also works with no camera. The planner samples 33 baseline locations across the footprint and favors the best worst-case intersection angle. If the outline still gives shallow angles, it looks for a better line just outside the footprint. Use **Keep A–B inside** for tight spaces. Changing this setting moves the references, so set both marks again before continuing. Tap the drawing or enter a point number to jump across a dense scan. Set A and B in the order shown. Strike arcs at the two distances and choose the indicated side. For nearly tangent arcs use the displayed distance along A–B and a square. Check each new point against the previous mark. At the last point enter a long span as a cross-check. This local comparison checks a single distance and cannot detect a common shift, rotation or reflection. It never earns a camera grade.

### Two marks and two independent checks

Quick placement remains the default. On iOS and Android development builds or in a compatible WebXR session choose **Use two marks** for a drawing with at least 0.5 m between A and B. Set these marks independently with a physical tape. Use the drawing order, including the vertical A–B direction on tall plans. The native apps use the default spacing and clearance from the web planner. Quick Look is a separate model preview.

1. Sight A, then B. Look at each again from a slightly different position. The app hides guides while collecting these four observations.
2. Each pair of readings at the same mark must agree in 3D. All four horizontal A–B distances must agree with the plan. The common limit is the smaller of 15 mm and 1% of the planned span. Platform tracking and floor checks may reject a placement earlier.
3. Retwin averages each pair, aligns the baseline direction and puts its midpoint halfway between the observed endpoints. It transforms the drawing center by the same rotation and translation. It never stretches the drawing to match the readings. A consistent bias in either sight can survive.
4. Mark the projected centers of the single and double diamonds on the floor. They identify a corner well away from the baseline and another well separated from the first. A straight or narrow layout can have fewer usable checkpoints. Exit AR and select **Check placement**. Enter the measured A–B distance, choose the observed side, then enter the two measured distances to each spot. Read corrections in drawing coordinates. Recheck the whole placement when a mark disagrees. These readings stay local to the dialog and never award a grade or override a stopped field report.

Do not derive A and B from the AR projection when checking global alignment. A shift of the entire AR scene could otherwise move the controls and the test points together. In Quick Look, manually align the rings with the two independent marks before measuring the projected diamonds.

**Tracked phone, without prints.** The [iOS](../native/ios/README.md) and [Android](../native/android/README.md) development companions accept the same plan. For manual aiming, set the center and sight a point about 2 m toward the plan’s right. Both apps filter stationary hits and watch for relative drift. Guides follow the specified tape width and side. Tracking loss hides the guides. Re-establish placement before continuing. The returned AR observations are **ungraded**.

**Matching shared walls.** When returning to the original room, walk past intersecting walls. Show a feature that distinguishes the intended bay from nearby copies. If a wall is hidden, another bay can have more visible corners and a cleaner fit. Retwin can flag both locations as ambiguous. Before confirming, check the origin and direction against a physical mark established independently of the camera.

Both apps discard an unconfirmed wall match if a supporting wall loses tracking or a new wall qualifies while the app is matching or showing the preview. Reacquire the floor and walls if tracking was lost. When new walls qualify, [iOS](../native/ios/Retwin/FieldTracker.swift) retries automatically in **Match shared walls** once it has enough observations and the floor is under the crosshair. On [Android](../native/android/src/main/java/app/retwin/field/FloorRenderer.java), select **Find shared walls** again.

**Browser with a measured floor.** For an advanced camera setup use **Placement tools → Advanced · Printed tags → Survey with floor tags**. Print at actual size, check the 100 mm bar, measure the black square and keep a white margin of at least one eighth its width. Use four to eight distinct flat prints of the same size. Keep all visible across three sideways views. Spread them in both directions across the work. The lowest detected number defines the scan origin. Its arrow points up on the plan. Manual entry accepts the numbers on your own prints, with the first row as the origin. The print numbers identify observations. They carry no prior knowledge of the building.

- The solver fits all four sides and both diagonals of every print to a common floor plane. A joint refinement follows initial homography estimates. It combines three observations using the trained variance model. The solver also checks estimated camera displacement, pair separations and each print against a plane reconstructed from the other prints. A joint robust fit uses all three sets of image corners. Retake the last view if needed. A change of viewpoint cannot certify physical scale.
- Check the longest center-to-center span using a tape. Disagreement beyond the tighter of the configured tolerance and 6.35 mm prevents confirmation. Verify origin and rotation against a separate distant mark. The suggested check is the retained floor vertex farthest from the tag centroid. Use a mark established independently of the camera overlay.
- The room transform acts on the tracking references. Editing the placement leaves the source lines at their original dimensions. A fresh confirmation starts a new verification record. Reports preserve the earlier measurements as history. The camera survey records the model version and view count.
- A live lock needs at least four surveyed tags. A stale camera feed or missing evidence removes the lock. Move back into view and wait for a fresh lock. A photograph cannot record a check.

**Shared wall.** Use a known wall reference when it is genuinely shared. The historic [shop trial](shop-test.md) describes a specific bezel. The source detector does not assume its diameter. Keep source floor measurements separate from the center height in the destination.

## Where inference runs

The [two rankers](model-card.md) order wall and face candidates locally. Geometry identifies boundary support, fits metric dimensions and checks whether the visible side is plausible. On a phone, the [registration model](../src/lib/registration.ts) estimates variance from range, incidence, independent view count and observed scatter. It was trained on 20,000 simulated observations, with 500 validation jobs and 1,000 separate calibration jobs. Runtime weights are bundled. No account or online model call is required.

The native apps send up to 40 of the nearest eligible walls, each observed from at least three distinct positions. The matcher intersects finite wall segments and considers up to 32 distinct observed corners and 24 plan corners. It tests rotations and translations at fixed scale. A fit needs at least three well-spread pairs and must match at least 55% of the smaller corner set.

If two fits move any corner of the plan’s bounding rectangle apart by more than the job tolerance (at most 6.35 mm), the matcher checks for ambiguity. A tie in corner count with similar residuals can trigger abstention. A competing fit can also trigger it with fewer corners or higher residuals if it uses at least three observations outside the leading fit, has reduced chi-square at most 8 and has predicted error at most 50 mm. These are screening limits. An unseen bay, a bay outside the search limits or a shared sensor bias can still lead to the wrong placement.

The web floor solver uses the same variance predictor with approximate range and incidence derived from each print. These camera proxies require separate physical calibration.

## Reproduce the evidence

Run from the repository root after installing dependencies. Only the explicit write command replaces the bundled registration weights. Rebuild the shared asset and both native apps after changing the weights or bridge.

```sh
npm run train -- --verify
npm run train:registration -- --verify
npm run build:registration
npm run test:registration
npm test -- --maxWorkers=4
npm run build
```

To deliberately regenerate the variance model, run `npm run train:registration -- --write`. The [training script](../training/register.mjs) prints results before export. Do not use the test outcomes as fresh training labels. The [opt-in field example](training-data.md) exports a separate numeric record for error analysis. It never uploads a room, teaches a visual detector or trains on a purchase.

For browser acceptance, run `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort` in one terminal. With Playwright and its Chromium binary available, run `npm run test:browser` in another. Set `PLAYWRIGHT_MODULE` to an absolute Playwright module directory if installed separately. The test also accepts a loopback `RETWIN_URL`. It uses fresh browser profiles and saves screenshots, test handoffs and PDFs in a temporary directory. The camera receives rendered pixels from a synthetic room. This tests browser behavior only.

### Two distinct synthetic experiments

The first table assumes known correspondences. The metric is the 95th percentile of the largest miss across five target positions in each of 2,000 jobs per condition. All numbers are millimeters. No sensor hardware participated.

| Observation choice | Standard | Harder noise |
| --- | ---: | ---: |
| Widest pair | 13.709 | 26.248 |
| All, equal weights | 7.859 | 17.872 |
| All, scatter weights | 6.585 | 15.457 |
| All, learned weights | 5.679 | 14.213 |

The calibrated experimental bound covered 1,909 of 2,000 standard jobs and 1,671 of 2,000 harder jobs. A uniform 10 mm shift made all 1,438 nominally green predictions in that condition exceed 6.35 mm. This is why matching confidence alone cannot authorize a tape job.

[The second experiment](../training/registration-benchmark.mjs) runs the shared JS bundle against 250 synthetic six-corner rooms per condition (seed 38902). In the two conditions with unequal visibility, a complete second bay sits 18 m away with independent rotation and noise (seed 38903). Input order alternates. The intended bay loses one corner or two adjacent corners. The simulation adds Gaussian noise with a standard deviation of 1 mm per axis.

| Input | Result |
| --- | --- |
| One corner missing, plus clutter | 250 matches. The 95th percentile of the worst miss was 1.854 mm. |
| Two fully visible copies of the same room | 250 ambiguous results |
| One corner hidden in the intended bay, second bay fully visible | 250 ambiguous results |
| Two corners hidden in the intended bay, second bay fully visible | 250 ambiguous results |
| Unrelated geometry | 250 declined |
| Only one observation | 250 declined |
| All observations shifted by 10 mm | 250 matches, all beyond tolerance |

The previous matcher selected the wrong bay in all 500 trials with unequal visibility. The current matcher withheld a proposal in all 500. The benchmark starts with extracted landmarks. It does not exercise phone tracking, wall detection, live retries or physical tape placement. Those checks remain open on real devices.

## How precise is a layout without prints?

The following tests exercise different parts of the system. The simulations do not set limits on real phone error.

| Test | 95th percentile horizontal miss |
| --- | ---: |
| [iOS filter](../native/ios/README.md), 3 m target, independent jitter with isolated outliers | 11.28 mm at 0.6 m sighting span, 3.01 mm at 2 m |
| [Android filter](../native/android/README.md), 1.625 m target, fixed aim offset plus independent jitter | 9.33 mm at 2 m on accepted pairs |
| Same Android geometry with stronger, temporally correlated errors | 31.06 mm at 2 m |
| Two tape distances, 1 mm standard deviation per reading | 3.04 mm per point, 4.24 mm for the worst point in each job |
| Two tape distances, 2 mm standard deviation per reading | 6.08 mm per point, 8.48 mm for the worst point in each job |

The native trials use different inputs and target distances. They cannot rank the devices. A common 20 mm shift passed relative checks in the iOS test. In the Android test a common 50 mm shift also passed. These are examples of undetectable bias.

Run `npx vitest run src/lib/roomAccuracy.test.ts` for the tape experiment. It cuts the known GLB, rounds the instructions to 0.1 mm and reconstructs all ten corners against the independent drawing. In 10,000 layouts per condition, one random baseline-length error is shared by all ten points. Each radius also gets an independent Gaussian error of the same standard deviation. All ten corners fell within 6.35 mm in 9,993 jobs at 1 mm and 6,954 at 2 mm. A and the direction of A–B are assumed exact. Wrong scale, tape stretch, hand placement, floor slope, origin and direction errors can move the whole job. A 1% scale error alone moves a point 3 m away by 30 mm.

For a phone trial, lay out independent targets from a dimensioned plan and cover them during placement. Reveal them after the phone has placed the guides. Measure signed misses near and far, walk a loop and repeat. Log the phone, lighting, surface, angle, target distance and every failed attempt. Repeat after restarting tracking. Keep Quick Look, WebXR, native tracking and printed surveys separate.

### Paired test on the 120 × 96 inch CAD room

Run `npx vitest run src/lib/roomControlTrial.test.ts --reporter=verbose`. Each condition uses 2,000 attempts without retries with ten known points, a random horizontal pose and exact physical reference spacing. Each sight samples 12 frames. Nominal Gaussian errors per horizontal axis are 2 mm fixed for each sight plus 2 mm per frame. The harder condition raises the fixed component to 6 mm. These synthetic tests use the browser filter and geometry. They exclude phone optics, source distortion, human aiming mistakes and real floor irregularities.

| Nominal test | Accepted | Point p95 | Worst corner per job p95 | All ten within 6.35 mm |
| --- | ---: | ---: | ---: | ---: |
| Quick, 2 m sight | 1,999 | 6.86 mm | 9.45 mm | 1,536 |
| Quick, 3.048 m sight | 1,999 | 5.99 mm | 7.77 mm | 1,742 |
| A → B → A → B, 3.048 m | 1,999 | 3.41 mm | 4.41 mm | 1,996 |

The 6 mm condition accepted only 1,041 attempts in four-sight mode. Of those, 534 exceeded 6.35 mm somewhere. The first checkpoint missed 177 of those layouts. Two checkpoints missed 65, while false warnings on the 507 good layouts increased from 31 to 58. The checks assume an independent 1 mm Gaussian error for each tape radius and correct identification of the side. Together the checkpoints detected a rotation around the first mark that displaced the second by 30 mm in all 1,999 accepted trials. An isolated 30 mm sideways error at B failed the repeat check. A repeated 30 mm sideways error at B passed the repeat check and was detected by the tape check in all 1,999 accepted trials.

## Before relying on a result

Follow the [never events and stop rules](never-events.md). For a browser floor survey, record independent measurements on every guide, including at least five distinct floor locations at least 100 mm apart. Cover both outer fifths of each plan axis spanning 400 mm or more. At least 90% of locations must be inside the displayed bounds, with a calibrated green floor check and every measured miss within the original limit, current limit and 6.35 mm. Repeating a reading does not erase a miss. A changed calibration, plan or placement excludes stale readings. These are checks on sampled locations.

For a release trial, use a dimensioned source and independently surveyed destination marks. Preserve a set of near and far marks unknown to the solver. Include a different room, a repeated layout, a moved reference, a wrong scale, an interrupted camera and an offline restart. Compare a manual tape layout, browser camera, ARKit and ARCore on the same work. Measure setup and rework time, false placements, refusals, recovery time, worst physical miss and coverage by device. Log every failure, including jobs that never align. Have a first-time operator complete and return the report unaided. Until that evidence exists, the quarter-inch target remains a test criterion.
