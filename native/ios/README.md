# Retwin Field for iPhone and iPad

This is a local, free iOS 17+ preview. It opens an exported phone plan, uses ARKit to place it at 1:1 and returns an ungraded field report. Use the browser for scan preparation, tape settings and calibrated tape checks. The native preview keeps the plan and most recent confirmed record in memory. There are no sales, automatic uploads, model training, accounts or background service.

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

1. Choose **Save → Send plan** on the computer. Transfer the `.plan.retwin.json` to Files. Choose **Open plan** on the device. Review the name, run count and bounding dimensions. The reader accepts plans with floor guides up to 8 MB and 100,000 points.
2. Choose **Start camera**. Move slowly over the destination floor until the phone recognizes the surface. Pause with the crosshair where the center of the plan’s bounding box should go. Tap **Set center** when the ring turns cyan.
3. Aim along the same floor in the direction that should correspond to the right of the plan (+X). A long, straight floor seam makes a useful reference. The second point only defines direction. Aim for a span of 2 m or more. Move closer to the second point if necessary. The minimum span is 0.5 m. Pause and tap **Set direction**. Use **Redo center** to start over.
4. Check the 1:1 layout. Blue bands follow the exported tape width, per-line stock and chosen side. The white stripe is inset against the reference edge, or centered for centered runs. The heading slider rotates about the center. The fine buttons change heading by 0.05°. Arrows move in the original proposal’s X and Z directions by 1, 10 or 100 mm. These are control increments. Always compare position and scale to independent physical marks before taping.
5. Check floor, scale and direction against independent physical marks. Acknowledge this check before **Confirm position**. Each adjustment clears the acknowledgment. **Rescan** resets tracking and starts a fresh map. Leaving the active app or interrupting the camera ends the scan. When supported, [scene depth](https://developer.apple.com/documentation/arkit/arframe/scenedepth) supplies a diagnostic center-pixel reading along the camera axis. It never rescales the plan or upgrades its accuracy.

If the original walls are present, use **Match shared walls**. Walk past intersecting walls and look at the floor. The shared model uses observed wall spans, range, incidence, lateral scatter and distinct views. A wall needs three anchor updates from camera positions at least 15 cm apart. Repeated frames from one position do not count. Missing or ambiguous matches show a reason. A shared bias in the camera or a second identical room can still yield a convincing fit. Choose **Place in a different room** to return to the two-point method.

### Optional measured setup

For a plan spanning at least 0.5 m, choose **Use two marks**. You need a tape measure and two small marks you can identify again. No printed tags are needed. The phone uses the same A and B locations as the web field sheet.

1. Measure the displayed distance between the centers of A and B on the destination floor. A → B runs left to right on a wide drawing, top to bottom on a tall drawing. Leave space for the layout on the sides indicated. The line can lie outside the outline.
2. Aim at the physical center of A and choose **Set A**. Walk to B and choose **Set B**. Walk back to **Recheck A**, then return to **Recheck B**. The crosshair shows the observed span on the first walk and the gap to the original mark on each return. Keep both marks in place. If the checks disagree, recheck the distance and use **Restart marks**. Tracking loss requires **Rescan**.
3. Compare the full-size preview to independent measurements before confirming. An adjustment moves the layout manually and requires a new physical check. **Quick center** returns to the default setup.

The phone compares both 3D return gaps and all four horizontal A–B lengths. Each gap and each absolute difference from the plan span must stay within 1% of the span, capped at 15 mm. A 30 mm sideways miss at B changes a 3.048 m span by only about 0.15 mm. The second visit to B exposes that miss. Averaging each pair and aligning the plan and measured midpoints shares residual length error equally without stretching the drawing. A consistent error on both visits can still pass. The result remains a manual, ungraded placement.

### What the automatic checks measure

Horizontal and vertical [plane anchors](https://developer.apple.com/documentation/arkit/arplaneanchor) provide floor and wall candidates. The reticle accepts the nearest horizontal hit on [detected plane geometry](https://developer.apple.com/documentation/arkit/arraycastquery/target-swift.enum/existingplanegeometry) within 4.5 m. Shallow rays and known non-floor surfaces are excluded. A surface without classification must be more than 0.7 m below the camera and have a bounding rectangle of at least a square metre and agree with known floor heights. Check for desks or raised platforms. Both points must lie on the same tracked plane with at most 15 mm difference in height.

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

Once aligned, the amber diamonds locate the independent checks on the web field sheet. A single outline identifies the first point. Two nested outlines identify the second. Use the distances on the field sheet to locate each point with a tape measure and compare it to the open center. The diamonds disappear while you acquire marks or record a miss.

After confirmation, tap a visible floor corner or endpoint. The four orange dots surround the selected point. Check the line and point number, measure its distance to an independent mark and enter the miss in millimetres, including zero. Tap **Record**. Measuring again appends another observation and preserves the earlier miss. These optional observations have no frozen camera prediction and never earn an accuracy grade.

**Stop taping** if a miss exceeds the smaller of the plan target and 6.35 mm. Retwin records the miss, removes the guides and freezes the report. A repeat zero cannot clear the stop. Save the report, correct the layout and check the reference marks before rescanning for a new placement. A full report also stops guidance at 500 measurements.

Choose **Share report** to save or send a `.report.retwin.json` file, then import it on the computer. The report includes plan geometry, notes, position and independent misses. An adjusted match is recorded as manual with zero matched corners. The app does not export camera frames, depth maps or activation data. Sharing uses the system sheet and a temporary file. Choose the destination yourself.

If tracking fails or the camera stops, **Share last report** exports the frozen record. Confirming a fresh position or opening another plan asks before replacing that report. Choose **Keep report** to save a copy first. Reports stay in memory until replaced or the app closes. A failed import leaves the previous plan available for review only. The app rejects measurements and exports tied to a different plan or a different phone export of the same plan.

## When guidance is withdrawn

The tracker requires three advancing normal frames. It checks [tracking state](https://developer.apple.com/documentation/arkit/managing-session-life-cycle-and-tracking-quality), capture order, current frame lag and a 350 ms callback timeout. A timer checks for missing callbacks every 75 ms while the main thread can run. Proposals older than 750 ms are discarded. The app rechecks support planes, anchor presence and the displayed transform at all four floor bounds before accepting a position or a measurement. The smaller of the plan's green limit and 6.35 mm sets a withdrawal threshold. It does not establish physical accuracy.

Loss of support or camera continuity during placement hides the guides and requires **Rescan**. Leaving the active app or interrupting the camera ends the scan. The next placement needs a new physical check. Independent measurements are still necessary when the camera, map and anchors drift together.

## Physical checks still required

On both a depth device and a camera-only device, compare the same measured room, a symmetric room and an unrelated destination. Check floor identity, guide positions on independent marks, the direction of a known turn and drift after returning to the start. Exercise camera permission denial, tracking loss, interruption, recovery, foreground return and airplane-mode import. Record device, OS, room, ground truth and actual misses. A visible position or a low estimated fit alone cannot establish placement accuracy.
