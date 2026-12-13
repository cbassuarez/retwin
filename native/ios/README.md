# Retwin Field for iPhone and iPad

This is a local, free iOS 17+ preview. It opens an exported phone plan, uses ARKit to place it at 1:1 and returns an ungraded field report. Use the browser for scan preparation, tape settings and calibrated tape checks. The native preview keeps the plan and most recent confirmed record in memory. There are no sales, automatic uploads, model training, accounts or background service.

On a LiDAR device the app builds a room model from ARKit scene reconstruction: known floor, blocking surfaces and walls. Either the floor plane or the room model can support a placement, and any of them can block one. Other devices keep floor and wall planes and depth samples. See the [room model plan](../../docs/world-model.md).

## Build and check

With the web dependencies installed, run these from the repository root on a Mac with Xcode and XcodeGen.

```sh
node native/shared/build.mjs
sh native/ios/Tests/check.sh
cd native/ios
xcodegen generate
xcodebuild -project RetwinField.xcodeproj -scheme RetwinField \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$TMPDIR/retwin-field-sim" \
  CODE_SIGNING_ALLOWED=NO build
```

Regenerate the shared JavaScript after changing weights or registration code. XcodeGen copies it into the app. For an iPhone or iPad, choose your development team in Xcode, select the device and run the app. The generic Simulator build tests compilation and packaging. AR world tracking requires supported hardware.

The host check generates plans with the web exporter, opens them in Swift using the bundled JavaScriptCore logic, rejects a stale revision and a renamed report, and checks an asymmetric synthetic room. It covers measured and stock tape widths, all five sides, repeated observations, insufficient evidence, a six-corner rigid match, world-coordinate sign, scale and a centered rotation. It returns two reports through the web importer and checks the source revision, original export identity, repeated marks and absence of graded checks. It exercises the Swift decisions with synthetic frame timing, lost floor and wall support, simulated anchor movement, a delayed solve and a changed record during export. These checks do not exercise the ARKit delegate or actual camera.

## Place a plan without tags

1. Transfer the exported `.plan.retwin.json` to Files on the phone. Use **Open plan** or open the file with Retwin Field from Files. Retwin registers as an alternate viewer for JSON and accepts only exported phone plans with the correct suffix, identity and revision. Once a valid plan opens on a supported device, Retwin requests camera permission and starts placement. Choose **Open camera** to retry. The preview draws full-size tape bands from the phone plan, including wall runs when present. Source meshes stay on the authoring device. The example’s Gaussian splat and in-place roll changes are available in the browser. The reader accepts plans with floor guides up to 8 MB and 100,000 points.
2. **Place.** Look around and pause where you want the layout. A grid follows the detected floor. Fine lines are 25 cm apart, heavier lines one meter. The center snaps to intersections. Drag between cells and turn with two fingers in quarter turns. A clearly observed nearby wall can instead attract an edge, with an 8 cm gap and 25 cm steps along it. The tape keeps its actual scale. Scan the area under the whole outline to enable placement. If blocked, try another spot or use **Try nearby space** when offered.
3. **Place here** holds a reversible, ungraded preview. Verify important locations and scale independently before applying tape. **Move layout** reopens placement until you record a manual check.
4. **Tape.** Follow the arrow along the strip. Tap another strip or choose **Next strip**. **Reverse** changes walking direction. Look up from the screen before walking. The rendered stock colors are approximate. The white stripe follows the reference edge, or the middle for centered tape.
5. **Check tape.** The virtual bands disappear. Aim at a straight portion of the real tape and keep both edges visible. A ring can suggest a nearby spot when you aim at a bend. Move slightly sideways while keeping the same spot in view. If a consistent offset exceeds the project limit, the arrow points toward the planned center. Its display length is fixed. Verify the spot before moving tape. A camera comparison never becomes an independent check.

If Retwin flags a source scan, its review note follows the plan and the camera continues to display a preview warning. Verify the original geometry and scale independently before taping.

The camera places the layout on the floor it sees. The methods below are Pro floor plan tools for a few operators who refine that placement. They are free in the preview. Before confirming a position, turn on **Settings → Advanced → Floor plan tools**, then open **Place in room** in the camera controls. Turning the tools off returns to **Snap to grid**. The menu marks the current method. Choose **Snap to grid**, **Aim center and direction**, **Use two marks** when available, or **Match shared walls**. The three advanced alignment methods retain fine heading and offset controls. They use the chosen references directly and may include unobserved floor. Verify clearance and every mark independently. Choosing a different placement method discards the current preview. Selecting the current method keeps the preview in place. Printed reference surveying remains available in the browser.

For **Aim center and direction**, sight the middle of the plan bounds with **Set center**. Then sight a point toward the plan’s right on the same floor. A span of 2 m or more gives a steadier heading. The minimum is 0.5 m. Choose **Set direction**. This changes orientation only. The fine buttons change heading by 0.05°. The offset arrows move in steps of 1, 10 or 100 mm along the original axes. These increments describe the controls.

For **Match shared walls**, walk past intersecting walls and look at the floor. The shared model uses observed wall spans, range, incidence, lateral scatter and distinct views. A wall needs three anchor updates from camera positions at least 15 cm apart. Repeated frames from one position do not count. A shared bias or a second identical room can still yield a convincing fit. **Snap to grid** returns to the default.

### What the phone observes

[World tracking](https://developer.apple.com/documentation/arkit/understanding-world-tracking) supplies a gravity-aligned pose and floor and wall anchors. A nearby wall can suggest an orientation without matching the original room. On supported devices [scene depth](https://developer.apple.com/documentation/arkit/ardepthdata) adds high-confidence depth samples. Retwin uses camera intrinsics to put those samples into world space. The default snap uses the same origin and axes as the visible grid. Retwin checks a rectangular envelope covering both sides of every tape band. It tests observed vertical partitions, raised horizontal surfaces and a four-second map of repeated depth returns. One wall observation can block an intersection. At least three separated, consistent observations are required to suggest an edge alignment. A small dead band helps keep a steady hand from alternating between cells.

The initial preview can extend over unseen space. **Place here** requires the whole envelope within the observed floor boundary and fresh ray hits at its center and corners. The grid disappears once you confirm. Lost support or a new obstruction stops the guide without moving it. Occlusions, glass, small objects and steps can still be missed. Concave layouts can be blocked by empty space inside the envelope. Independently verify every important clearance.

During **Check tape**, the app reads [uncomposited camera pixels](https://developer.apple.com/documentation/arkit/arframe/capturedimage) locally. It samples five transverse profiles along a 32–90 mm section of actual band geometry, accounting for tape side and nominal or measured width. The projected width must cover at least 14 pixels. The detector needs two opposing edges consistent with width and color, with at least four agreeing profiles. It rejects competing peaks. A local indication needs three consistent observations, including viewpoints separated by at least 8 cm within 2.5 seconds. A blocked view, missing edge, conflicting result or capture gap over 350 ms restarts the comparison. Arrows are reprojected on each advancing pose. Tape widths outside 12–120 mm, ambiguous edges, glare and tight turns may have no indication. Similar stripes on a floor can fool the detector. Seeing one stretch cannot prove identity, endpoints, scale, height, absolute alignment or the rest of the run. No image, detection history or automatic measurement is returned in the report.

### Optional measured setup

For a plan spanning at least 0.5 m, choose **Use two marks**. You need a tape measure and two small marks you can identify again. No printed tags are needed. The phone uses the same A and B locations as the web field sheet.

1. Measure the displayed distance between the centers of A and B on the destination floor. A → B runs left to right on a wide drawing, top to bottom on a tall drawing. Leave space for the layout on the sides indicated. The line can lie outside the outline.
2. Aim at the physical center of A and choose **Set A**. Walk to B and choose **Set B**. Walk back to **Recheck A**, then return to **Recheck B**. The crosshair shows the observed span on the first walk and the gap to the original mark on each return. Keep both marks in place. If the checks disagree, recheck the distance and use **Restart marks**. Tracking loss requires **Rescan**.
3. Compare the full-size preview to independent measurements before confirming. An adjustment moves the layout manually and requires a new physical check. **Snap to grid** returns to the default setup.

The phone compares both 3D return gaps and all four horizontal A–B lengths. Each gap and each absolute difference from the plan span must stay within 1% of the span, capped at 15 mm. A 30 mm sideways miss at B changes a 3.048 m span by only about 0.15 mm. The second visit to B exposes that miss. Averaging each pair and aligning the plan and measured midpoints shares residual length error equally without stretching the drawing. A consistent error on both visits can still pass. The result remains a manual, ungraded placement.

### What the automatic checks measure

Horizontal and vertical [plane anchors](https://developer.apple.com/documentation/arkit/arplaneanchor) provide floor and wall candidates. The reticle accepts the nearest horizontal hit on [detected plane geometry](https://developer.apple.com/documentation/arkit/arraycastquery/target-swift.enum/existingplanegeometry) within 4.5 m. Shallow rays and known non-floor surfaces are excluded. A surface without classification must be more than 0.7 m below the camera and have a bounding rectangle of at least a square meter and agree with known floor heights. Check for desks or raised platforms. Both points must lie on the same tracked plane with at most 15 mm difference in height.

Each point uses a sliding window of up to 12 observations spanning at least 300 ms. At least eight hits, including the newest, must lie within 12 mm of the coordinate-wise median. A motion test compares the beginning and end of the cluster. A fresh ray at the button press must still agree with the accepted mean. After placement the app compares both [anchors in the current frame](https://developer.apple.com/documentation/arkit/arframe/anchors). It rejects more than 20 mm relative movement or a change in heading corresponding to more than 12 mm at the far edge. The separate checks on the center, floor and displayed layout use the stricter withdrawal threshold below.

### Reproducible synthetic check

`Tests/check.sh` compares 1,000 paired placements with a target 3 m from the center. Each endpoint has 12 observations at 30 Hz with independent uniform jitter of ±5 mm per horizontal axis and ±2 mm vertically. The sixth observation also has a 45 mm horizontal outlier. All three methods see the same underlying jitter.

| Method | Span | Horizontal error at the 95th percentile |
| --- | ---: | ---: |
| First observation at each end | 2.0 m | 8.94 mm |
| Filtered | 0.6 m | 11.28 mm |
| Filtered | 2.0 m | 3.01 mm |

This isolates the effect of random jitter and span. Real AR observations can be correlated and subject to drift, scale error and aiming bias. A separate test translates both anchors by 20 mm. A visible change after confirmation fails the displayed-position check. If the entire 20 mm bias is already present during capture, both checks can pass with the error intact. Device accuracy still needs physical measurement.

## Return a field record

Choose **Settings → Advanced → Record an independent check** after placing the layout. The amber diamonds locate the independent checks on the web field sheet. A single outline identifies the first point. Two nested outlines identify the second. Use the distances on the field sheet to locate each point with a tape measure and compare it to the open center. The diamonds disappear while you acquire marks or record a miss.

Confirm the independent marks and tap a visible floor corner or endpoint. The four orange dots surround the selected point. Check the line and point number, measure its distance to an independent mark and enter the miss in millimeters, including zero. Tap **Record**. Measuring again appends another observation and preserves the earlier miss. These optional observations have no frozen camera prediction and never earn an accuracy grade.

**Stop taping** if a miss exceeds the smaller of the plan target and 6.35 mm. Retwin records the miss, removes the guides and freezes the report. A repeat zero cannot clear the stop. Save the report, correct the layout and check the reference marks before rescanning for a new placement. A full report also stops guidance at 500 measurements.

Choose **Share report** on the independent check screen or **Settings → Share report** while taping or checking the tape. Save or send the `.report.retwin.json` file, then import it on the computer. The report includes plan geometry, notes, position and independent misses. An adjusted match is recorded as manual with zero matched corners. The app does not export camera frames, depth maps or activation data. Sharing uses the system sheet and a temporary file. Choose the destination yourself.

When you confirm placement, Retwin saves the observed floor patches and wall segments in plan coordinates with the report. The printed field sheet uses these outlines for orientation. Coverage can be partial, and a floor patch can end where the scan stopped. Check distances in person. A roll change keeps the same drawing.

If tracking fails or the camera stops, **Share last report** exports the frozen record. Confirming a fresh position or opening another plan asks before replacing that report. Choose **Keep report** to save a copy first. Reports stay in memory until replaced or the app closes. A failed import leaves the previous plan available for review only. The app rejects measurements and exports tied to a different plan or a different phone export of the same plan.

## When guidance is withdrawn

The tracker requires three advancing normal frames. It checks [tracking state](https://developer.apple.com/documentation/arkit/managing-session-life-cycle-and-tracking-quality), capture order, current frame lag and a 350 ms callback timeout. A timer checks for missing callbacks every 75 ms while the main thread can run. Proposals older than 750 ms are discarded. The app rechecks support planes, anchor presence and the displayed transform at all four floor bounds before accepting a position or a measurement. The smaller of the plan's green limit and 6.35 mm sets a withdrawal threshold. It does not establish physical accuracy.

A temporary tracking limitation hides the guides. **Review position** can restore the original pose within 12 seconds only when tracking stabilizes, the same anchors still support it and its rendered bounds still agree. This can never authorize an independent check. Compare the restored preview against the room again. Lost support, stalled frames, expired recovery or a changed placement requires **Rescan**. Leaving the active app or interrupting the camera ends the scan. The next placement needs a new physical check. Independent measurements are still necessary when the camera, map and anchors drift together.

## Geometry and image tests

Pass local plan paths to `sh Tests/check.sh` to inspect optional geometry. Paths are relative to this iOS directory or absolute. Sampling each floor strip at approximately 25 mm intervals gives the number of positions with suitable geometry for a camera probe and positions with a hint within 200 mm. These counts describe the plan, independent of any camera.

The host suite tests 128 analytic YCbCr stripes with known projection and varying texture across four orientations, widths and eight offsets. It includes wrong color, poor visibility, ambiguous edges, one-sided contrast, stale frames and insufficient motion. These are isolated software tests. They exclude optics, sensor noise, map drift, physical stock and floor conditions.

## Physical checks still required

On both a depth device and a camera-only device, compare the same measured room, a symmetric room and an unrelated destination. Check floor identity, guide positions on independent marks, the direction of a known turn and drift after returning to the start. Exercise camera permission denial, tracking loss, interruption, recovery, foreground return and airplane-mode import. Record device, OS, room, ground truth and actual misses. A visible position or a low estimated fit alone cannot establish placement accuracy.


### Walk-through on hardware

* Open the reference plan without printed tags. In portrait and landscape, acquire the floor, pan past a wall and rotate the layout. Check known spans before and after drags. Repeat on an older camera-only phone. Verify the selected floor physically.
* Observe a box in the footprint with and without LiDAR. Pan away and back. Log missed obstacles and false warnings. Reject any alternative that moves the layout without an explicit tap or alters scale.
* Put straight tape of the chosen stock on independently surveyed lines with hidden offsets of 0, ±5, ±12 and ±20 mm. Try in both directions under varied lighting. Check coverage and arrow sign. Repeat with a shadow, an empty floor, a nearby duplicate stripe, the wrong color and a different width. Record every wrong-way arrow, false indication and abstention.
* Cover the camera. Guidance must disappear. Uncover it at the same spot and at a similar bay. Changed or missing anchors must force a fresh survey. Confirm a physical miss beyond tolerance in the independent workflow and verify the frozen report survives recovery attempts. Camera observations must never add a report mark.
