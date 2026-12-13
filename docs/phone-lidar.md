# When a phone scan can support a walkthrough

Retwin should help someone decide where a room layout fits and which parts need another measurement. A fitted rim, a stable grid and a calibrated camera answer different questions. None can establish whether an imported wall is in the right place.

## A check at import

The dimension check is optional. When the file has units and the outline is clear, you can open the camera directly.

1. Open the model at file scale. When the selected shape has three well separated corners, **Check scan dimensions** offers a triangle on the actual horizontal section. Choose identifiable corners with a long, accessible A–B. Select a letter and then another vertex, or use the arrow keys on a letter. Moving a corner clears both measurements that depended on it.
2. In the original room, measure A–B, A–C and B–C separately at the stated cut height. Measure each straight line directly, including the diagonal. Calculating the diagonal from the other readings would assume the angle you need to check. The default section is 50.8 mm above the estimated floor. A protruding lip, a sloped wall at another height and a projected image are different references.
3. Compare all three distances. Agreement within 6.35 mm applies only to these spans. A partial or inconsistent set travels as preview only. If no single scale fits, check the units, corners and height. For a shape conflict, capture the corners and wall base again from the opposite direction. For a rim, check the source height with a plumb measurement and inspect the new cut.

Hiding a tape line keeps the readings if all three corners remain visible on the same section. If a corner goes away, Retwin keeps the plan in preview and leaves the old readings off the new points. Restoring the original corners brings the readings back unless you entered new ones. On a plan with multiple scans, the camera and both Field apps prioritize a missing floor over a routine reminder, in either scan order.

**Compare another scan** checks a second pass at the original file scales. A compatible reference and sufficient overlap are required. The comparison looks both ways, including returns that only appear on the second scan. The largest sampled gap is capped at a search radius of 100 mm. A value at the cap is a lower bound. A missing wall and incomplete coverage can produce the same result.

## Inspect floor heights

On a scan with an uncertain floor, confirm any missing units and select the reference. Open **Inspect floor heights** under the source warning. The camera action stays available without opening the inspector.

Retwin checks the middle 80% of near-horizontal surface area within 100 mm of the fitted floor. It counts the portion of each triangle below a given height, including triangles that cross the edge of the band. A 16 mm ramp drawn with two triangles used to show just 5.33 mm between their centers. The surface spans 12.8 mm between the 10th and 90th percentiles, enough to flag the ramp for review. The floor position, section and 6.35 mm threshold stay fixed.

1. Blue squares sit below the estimated source floor. Orange squares sit above it. A and B start on a separated pair with a large height difference. Blank areas lack consistent support. Check that both points represent exposed floor and the same physical surfaces you intend to measure.
2. Select A or B and tap a different square or use the arrow keys. The short blue lines show distances from the selected center to nearby edges of the section. Match those edges to real features first. A cut can include objects and gaps. Moving a point clears its old reading.
3. Measure down to both locations from one horizontal line. A shorter drop means a higher floor. Retwin compares the measured rise, drop A minus drop B, with the scan’s rise from A to B. Changing the height of the common line cancels in the subtraction.
4. If the rises differ by more than 6.35 mm, check the locations and any real step, then scan both areas and the wall base again from another direction. Agreement covers just the height difference between those two locations. These temporary readings stay in the inspector. They cannot adjust the plan, erase its preview warning or count as a field check.

The [grid](../src/lib/floorHeights.ts) tests 25 sample positions in each square against near-horizontal surfaces within 100 mm of the source level. Repeated hits at one location count once. A square needs its center and at least 13 supported samples. The central 80% must span at most 12.7 mm and the center must be within 6.35 mm of the local median. If the half-meter grid cannot find two separated areas on a narrow scan, Retwin tries smaller squares down to 250 mm, keeping the same height checks. The initial pair must be at least two squares and one meter apart. If neither grid has a pair, Retwin asks for a clearer capture. These rules screen out gaps and conflicting heights. A flat object can still resemble floor.

## Adjust the model scale

First confirm the file units, reference and floor. Finish any pending section edit. Use the actual section and clear any second-scan comparison. Retwin cannot combine this correction with **Trace the base**, a known face diameter or a previous scale adjustment.

Retwin shows a proposed multiplier before changing anything. Only A–B sets it. The multiplier is the measured A–B divided by the file’s A–B. The two other readings can rule out a correction but never change the multiplier.

- The three measurements must form a triangle. A–B must differ from the file by more than 6.35 mm, and the multiplier must fall between 0.95 and 1.05 inclusive.
- After applying that multiplier, A–C and B–C must each agree with their independent readings within 6.35 mm. If either fails, recheck the room and the file units. Do not average the ratios.
- Choose **Adjust scale using A–B** to scale the entire model uniformly. Retwin cuts the original mesh again at the same physical height. An explicit plumb measurement and the destination floor stay fixed. The original file stays unchanged.

Retwin keeps the file scale if a run disappears, a segment reverses or a corner becomes ambiguous. Each new vertex must stay within 6.35 mm of its expected scaled position. Each selected corner must match uniquely within 0.5 mm, and all three distances on the new cut must still agree within 6.35 mm. These are software checks on the section.

The result stays **preview only**. Compare the file, adjusted and measured lengths in **Source check**. The saved plan retains the multiplier, cut height, original and adjusted corners and all three readings. Floor and edge warnings still apply. During import, choose **Restore file scale** to undo the adjustment before changing the section. Check another length away from the triangle and verify the floor independently before taping.

For an example, stretch only the depth of a 4 m by 2.4 m room by 2%. The 4 m wall stays exact while the depth changes by 48 mm. A translation of the entire room by 100 mm preserves all three distances. Check position against independent marks in the destination.

## Check a distance outside the correction triangle

After **Adjust scale using A–B**, open **Check another distance**. This optional step leaves the route to camera preview open. A–C and B–C helped decide whether to accept the adjustment, so a new reading can reveal a problem they missed.

1. Find D and E on the adjusted outline. In a four-corner room the second point will be one of A, B or C. This checks a new distance but shares a corner with the original triangle. Use **Try another pair** before measuring if either point is unclear or the path is obstructed. A cut through the model cannot establish physical access.
2. In the original room, measure the straight horizontal distance at the indicated cut height from one common level. Record the reading before viewing the prediction. Never calculate it from the other distances or assume a right angle.
3. Choose **Compare distance**. Retwin shows the adjusted length, the measurement and their difference, calculated as adjusted minus measured. A discrepancy above 6.35 mm in either direction changes the warning to **Source measurements disagree. Preview only.** Recheck the landmarks and units, then rescan that area if they match. Retwin never uses this reading to select a different multiplier.

**Record again** keeps the same pair. The previous result stays in force until you submit the replacement. The plan retains the latest reading, so keep the full series in a separate field log for acceptance. The source check is part of the plan revision. A phone transfer preserves it without the mesh. If a cut or edit removes the points, Retwin keeps the original result off the current drawing. A field sheet can label a single conflicting pair whose original points are still present. A matching distance never clears preview status, adds a placement sample or verifies another location.

The [pair selector](../src/lib/extraSpan.ts) prefers actual legs between two new corners, then other clear spans, then a shared endpoint. It considers spans at least 400 mm long. A new point must be at least 100 mm from each original corner. Each endpoint must have a unique match on both sections within 0.5 mm of its expected position. The limited search can decline to suggest a pair. Hidden tape cannot make a wall disappear from the obstruction check.

The [browser test](../training/scale-browser.mjs) enlarges the example file by 2% and moves a recessed corner 30 mm before scaling. A–B, A–C and B–C agree after correction. The adjusted D–E return is 980 mm against a synthetic reading of 950 mm. The plan keeps the 30 mm discrepancy through export, reopening and printing. A second run without the distortion checks the adjacent 750 mm return in inches. These are controlled software tests. Neither is a physical measurement of a phone capture.

The saved plan contains the selected section coordinates and lengths in meters. A phone export omits the mesh. A source measurement never counts as a field check. Changing reference, geometry or cut invalidates the original comparisons. Agreement covers only those distances and says nothing about the rest of the model, vertical placement, handedness, or rotation.

## Provisional CAD check

The [section test](../src/lib/scaleSection.test.ts) scales copies of the [reference room](reference-room.md) to 98% and 102% of their original size. It uses the 120 in width for A–B and checks the 96 in depth and the diagonal against the drawing. The triangle labels here refer to the check tool. The drawing has its own corner labels.

After correction at a 2 in cut, the largest discrepancy across ten drawing corners and the 60 in floor-to-center height was under 0.1 mm in both cases. This tests the calculation on ideal geometry with known dimensions. It provides no estimate of phone scan accuracy, real floor error or camera placement error.

## Independent laser surveys

In the [Honka comparison](phone-survey.md), 6 of 24 comparable spans agreed within 6.35 mm. There was insufficient survey support for 16 more. No single scale fit all measured spans. The middle 80% of nearby floor heights varied by 32.4 mm in that mesh. Wall and rim imports now both use the measured variation when checking for sensitive edges. The layout remains a preview.

Retwin declined automatic placement for [Koivu](phone-survey.md#koivu). A separate floor experiment found that the choice of vertical axis changed which points could be compared. Establish a common level independently before using a height difference to diagnose a phone scan. Neither room establishes field accuracy.

## November development scans

The inputs are repeat observations of one installation, with no surveyed reference for the selected landmarks. Keep the gallery and cave sides separate. The projection clearance and bezel-to-screen separation belong to the gallery. The cave equipment offsets and the approximate range to the sloping back wall describe different features and directions. No rough dimension was used to choose a plane, fit a scale, determine the floor or label a pass.

| Test | Earlier estimator | Revised estimator |
| --- | ---: | ---: |
| Maximum apparent change in floor height when only the coordinate origin moves, Cave 2 | 4.54 mm | < 0.001 mm |
| Same test, Cave 3 | 5.12 mm | < 0.001 mm |
| Absolute difference in the two floor-to-rim-center estimates | 23.93 mm | 15.56 mm |
| Lower of the two fractions of sampled outline length near the other scan, within 6.35 mm | 4.50% | 5.07% |

The estimator now searches continuous height windows for horizontal surface area. It uses the area median of the selected band to trim nearby measurements before averaging. The origin test moves the same data in 1 mm steps from 0 to 9 mm. It measures a software artifact only.

The fitted rim diameters differ by 1.16 mm. The full meshes yield 16 and 22 runs at the default cut, with a missed sample in every run. Both alternate faces remain available. One divides a run, and the other omits an entire 202 mm return. The gallery and unnumbered scans yield no automatic layout. See [section sensitivity](automatic-sources.md) for how much of the outline survives a change of floor. A better floor estimate alone has not made this pair reliable for taping.

The 500 mm grid could not identify a separated pair on either narrow rim section. At 300 mm the second pass found seven supported centers in Cave 2 and twelve in Cave 3. The suggested pairs span different locations in each file. Their readings cannot be compared as repeated measurements until the same physical points have been located and checked in both.

As a [negative control](../src/lib/sourceScans.test.ts), we simulated three readings that agreed exactly on a 2% increase, then a 2% decrease, on each cave scan. All four sets passed the numerical check. All four new sections failed the geometry check at 50.8 mm. Retwin kept the file scale in every case. The simulated readings test the rejection behavior only. They provide no evidence that either scan has a 2% scale error.

### Windows repeat check, December 12, 2026

The local Cave 2 and Cave 3 samples did not reproduce the earlier GLB result. Their triangle centroids matched the OBJ exports within 0.01 mm per coordinate. The cached luminance samples differed from a fresh Chromium import. Both input sets missed the development limits.

| Sampled rim search | Diameter gap | Floor-to-center height gap |
| --- | ---: | ---: |
| Existing local sample caches | 31.34 mm | 25.03 mm |
| Fresh OBJ and texture import | 27.01 mm | 25.11 mm |
| Required for the repeatability test | < 2 mm | < 16 mm |

The unmodified source at `d76aee4` produced the same cache failure. These are differences between estimates of the same room. They do not quantify error against a survey. Keep both layouts in preview. Reproducing the earlier result requires the original GLB files paired with their browser samples. Preserve each export and texture set separately when comparing results.

## Independent acceptance

Record the physical readings **before** opening the predictions. Mark the exact rim edge and its center, then measure vertically to the original floor directly below it. Record side, station, height, direction, reference surface, units and repeat readings for each span. Use the same physical endpoints in every scan. Record measurement uncertainty and retain missed or ambiguous features. Reserve additional points for evaluation. A–B sets the scale, A–C and B–C influence whether Retwin accepts the adjustment, and any supplied plumb height sets the floor. Keep all of them out of the final independent score.

Repeat with a second operator, a different path and previously unseen rooms. Record device, capture app, export settings, mesh version and reference survey. Report the number of withheld layouts and wrong references alongside the distribution and maximum of errors on independent checkpoints. Evaluate the destination separately with the [shop test](shop-test.md) and [field acceptance criteria](GOAL.md). Leave physical acceptance open until measurements on the actual devices support it.

The comparison design draws on [Treccani, Adami and Fregonese’s cross-app study](https://isprs-archives.copernicus.org/articles/XLVIII-2-W8-2024/431/2024/isprs-archives-XLVIII-2-W8-2024-431-2024.html), which evaluates captures against an independent laser survey. [Apple’s RoomPlan](https://developer.apple.com/documentation/roomplan) is a reference for guiding capture while the person is still in the room. Retwin currently inspects imported geometry. It cannot recover unobserved surfaces from the mesh.

## Reproduction

Run `npm test -- floorHeights preparation floorStability extraSpan SourceSpanCaption` for local sampling, overlapping surfaces, signed drops, changing mesh density and corner selection. Run `node training/floor-browser.mjs` and `node training/scale-browser.mjs` against the production preview with the same Playwright settings as the browser suite. They check flat, sloped and stepped OBJ imports, hidden and restored lines, and the warnings and measurements in phone plans and field sheets.

Run `npm test -- sourceDimensions scaleSection sourceScale sourceNotice sourceReview floorStability cutSensitivity previewFrame` for geometry, scale and transfer tests. The optional `phoneCapture.scan` suite reads the three numbered sample caches in the ignored `local-twins/` directory. Set `RETWIN_SOURCE_SCANS` to the private directory with all four matching GLB and sample pairs, then run `npm test -- sourceScans phoneCapture.scan`. With the production preview running, `npm run test:about` checks the downloaded example through import, adjustment, save, reopen, undo and transfer. The simulated camera run in `npm run test:browser` follows the corrected plan into a field report.
