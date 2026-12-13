# Retwin Field for Android

This preview opens a Retwin phone plan with floor guides. It does not require the original scan. Once a valid plan opens, Retwin starts the camera with Android’s permission. Use **Start camera** to return after closing the preview.

The companion follows the device language for English, German, French, Japanese, Spanish and Brazilian Portuguese. Other languages use US English. The desktop language setting does not change the Android app. Imported names, labels, scan notes and IDs retain their original text. Field readings are still entered in millimeters, with either a decimal comma or a decimal point.

## Room drawings

Export a report after locking a quick placement or confirming a survey. The field sheet uses the observed floor polygon and tracked wall segments in plan coordinates. A reading freezes that observation with its pose. A roll change preserves it. Gaps indicate missing coverage. No camera image or reusable anchor is exported. These outlines do not grade placement.

## Build

Use JDK 17, Gradle 8.7 and Android SDK 34. From the repository root, after installing web dependencies, run

```sh
node native/shared/build.mjs
gradle -p native/android testDebugUnitTest assembleDebug
node native/android/check-apk.mjs
```

The debug APK is in `native/android/build/outputs/apk/debug/`. The app uses [Google Play Services for AR](https://developers.google.com/ar/develop/java/enable-arcore). Use an ARCore-supported device with the service installed. Google describes its data handling in the [Google Privacy Policy](https://policies.google.com/privacy).

## Place, tape and check

1. In Files, open or share the `.plan.retwin.json` with Retwin Field. If your file provider does not identify the file as JSON, use **Open plan** inside the app. The plan carries the footprint and tape settings. The source mesh stays on the authoring device. The example’s Gaussian splat and in-place roll changes are available in the browser.
2. Look around the space, then hold the phone still over a clear patch of floor. A grid with 25 cm spacing follows the tracked floor during acquisition and placement. The grid disappears while you tape and check. Its spacing reflects the AR estimate and cannot verify scale. The dashed outline is a full-size preview. The outline snaps to grid intersections and quarter turns, or lines up with a stable nearby wall. Wall alignment leaves 8 cm between the observed plane and the outside of the tape envelope. **Align to wall** requests a nearby wall explicitly.
3. Drag with one finger. Turn by a quarter turn with two. Scan the entire area under the outline. The spacing of your fingers never changes the size. Check the location and the facing direction. Confirm the surface is the real floor before tapping **Place here**. The selected strip brightens in the chosen tape color. Its width and side come from the plan.
4. Follow the highlighted strip, choose **Next** or touch a different run. To reposition the entire footprint, choose **Place again**. Losing tracking, leaving the supported floor or moving the two anchors relative to one another clears the guide. Once tracking recovers, compare the new preview with the room and any existing work before placing again.
5. Choose **Check tape**. Aim at a straight section, close enough for both edges to be clear. Keep the same spot in view while taking a small step sideways. A possible shift gets an amber arrow pointing toward the intended tape center. Its length is for legibility. Verify the placement before moving tape. Choose **Back to tape** to continue or **Finish** to close the camera.

On devices that support [ARCore raw depth](https://developers.google.com/ar/develop/java/depth/raw-depth), Retwin checks a fresh confidence-filtered sample for possible obstructions. Retwin checks the convex envelope of the physical strips against the tracked floor polygon, walls, raised planes and occupied depth cells. It looks for a nearby clear position and withholds **Place here** if the footprint lacks support or overlaps an observed obstacle. Loss of support after placement stops guidance without moving the plan. A new scan clears old observations. A concave layout can trigger a conservative stop, and unseen obstacles remain possible. Check the space and all critical clearances yourself.

If Retwin flags a source scan, its review note follows the plan and the camera continues to display a preview warning. Verify the original geometry and scale independently before taping.

The visual check samples the camera image before drawing guides. It tests opposing edges at the planned width, using the selected color for saturated tape and brightness for neutral stock. Five cross-sections follow a locally supported stretch of the physical tape. The detector can shorten the patch on curves. It refuses to project beyond an endpoint or across an unsupported bend. At least four rows must agree. Three observations and a camera movement of at least 75 mm are required. Missing edges and gaps over 350 ms restart the comparison. Glare, weak contrast, curves, very narrow tape, an incorrect roll and similar-looking floor features can prevent or mislead detection. An apparent match is local. The phone can share the same map error across both views. No camera observation enters an independent report or establishes a grade.

## Advanced independent checks

1. Open the phone plan and choose **Close camera**. Open **Settings → Advanced · Independent checks**. Under **Place in room**, enable **Set position by hand and record measurements**. Closing **Settings** keeps this choice. Collapsing **Advanced · Independent checks** switches back to quick placement.
2. Select **Start measured placement** and move slowly over the floor. Aim the white target at the center of the proposed footprint. Check that the surface is the actual floor. Hold still until the target turns blue and **Set center** becomes available. The center is the midpoint of the floor guides’ bounding box.
3. For a different room, follow the arrow along the intended right side of the plan (+X). Aim at the same floor at least 0.5 m away. Use 2 m or more when possible to reduce angular error. Hold still and select **Set direction**. The span sets the direction only. All dimensions stay at 1:1. **Change direction** retains the center.
4. For the same room, select **Set center** as above, then move sideways to show intersecting walls from several positions. Select **Find shared walls** in place of **Set direction**. The local registration model can decline a match. In that case try another view or set the direction by hand.
5. Check the actual floor and verify position and direction against independent marks. The solid line follows the guide. The shaded strip uses the plan’s tape side, width and corner joins. Select **Confirm position** and acknowledge both checks. Blue guides show the confirmed placement.
6. Tap a distinct white floor point. Check the guide and point number in the dialog. Move closer if nearby points overlap. Compare the point with an independent mark. Enter the miss in millimeters. Repeat observations are kept, including earlier misses. Select **Return field report** to close the camera and save a snapshot. If you cancel, use **Save previous report again** before closing the app.
7. Select **Import session** on the computer to review the placement and any recorded misses. These observations have no grade. They earn no credit toward the web field checks.
8. Record two misses and interrupt tracking, select **Reset**, press Back or pause the app. The guides must disappear. Select **Save field report** to recover both readings. Cancel the file picker and repeat the save. Check that the report still includes both readings.
9. If **Settings** is open, press Back to close it. Press Back from the report screen or try to start the camera again with unsaved readings. Cancel the prompt to preserve them. Saving or explicitly discarding them must allow a new placement with no previous measurements.

Amber diamonds identify the web plan’s separate tape checks once guides appear. Use the center of the single diamond for the first checkpoint and the center of the double diamond for the second. They stay amber after confirmation. These symbols add no measurements to the report.

## Use two marks

Quick placement remains the default. **Use two marks** and **Find shared walls** are Pro floor plan tools, free in the preview. For a plan with an A–B span of at least 0.5 m, choose **Close camera** and open **Settings → Advanced · Independent checks**. Turn on **Floor plan tools · Pro**, then select **Use two marks** under **Place in room**. Setting the position by hand to record independent measurements is not Pro. No printed tags are needed.

1. With a tape measure, make two small marks on the same floor at the displayed separation. Follow the plan view from left to right, or top to bottom on a tall plan. Allow the indicated space on each side of A–B. The marks can sit outside the outline.
2. Select **Start measured placement**. Aim at the physical marks in order and hold still for each capture. Select **Set A**, **Set B**, then move to another viewpoint for **Check A** and **Check B**. Guides and virtual crosses remain hidden while you sight the marks.
3. If the first span disagrees, check the spacing and aim at B again. If either repeat disagrees or tracking is lost, start at A again. Select **Redo marks** to discard a proposed placement. To return to quick placement, close the camera, open **Settings** if necessary and collapse **Advanced · Independent checks**.
4. Verify the amber guides against a separate point away from A–B before confirming. The report retains the manual placement and independent observations without a grade.

Both 3D repeat gaps and all four horizontal A–B combinations must agree within 1% of the planned span, capped at 15 mm. The app also rejects height differences above the same limit. It averages the two sightings of each mark and aligns the plan to their midpoint and direction at fixed scale. The second anchor continues to check for movement. These are internal consistency limits. An incorrectly measured baseline or an offset common to all sightings can still bias the result.

## When a miss stops guidance

A miss over the smaller of the plan target and 6.35 mm stops guidance immediately. Retwin closes the camera and keeps all recorded observations in memory, including the triggering miss. A later reading cannot clear that stop. The app also stops at 500 observations, the report capacity.

Select **Save stopped report**. If the file picker is canceled, the same report stays available to save again. Correct the position and check independent marks before making a fresh placement. Restarting without saving requires an explicit discard. Save before leaving the app. These observations remain ungraded even when they fall within the limit.

## What a steady placement means

Each point needs 12 distinct camera samples across at least 308 ms on a tracked upward plane. At least eight samples, including the latest, must lie within 12 mm of the coordinate-wise median. Retwin averages those inliers in the moving anchor’s local frame. The view must look down from at least 0.7 m above the surface. The app rejects small patches, grazing angles, ranges over 4.5 m and likely tabletops above another broad tracked plane. Confirm that the target is on the floor even when these checks pass.

All guides use a single floor anchor. A second world anchor checks the direction in manual mode. Loss of tracking, a horizontal or vertical change over 20 mm between anchors, or a heading change that would move the furthest guide by over 12 mm clears the placement. Tracking can move both anchors together, leaving these checks blind to absolute error. Blue means the operator confirmed the preview. Use independent physical measurements for actual tape positions.

## Interruptions and report identity

Only a phone export with valid geometry, tape settings and revision can start a camera session. The app keeps the exact plan text and binds the return to the source project, revision and issued copy. These identifiers detect accidental mix-ups. They do not authenticate the sender.

A missing camera update for 500 ms, a sensor timestamp rollback or a lost floor invalidates the placement. A separate UI check covers the guides if rendering stalls. The matcher uses tracked wall views from the last 15 seconds and discards answers older than 750 ms. A tap uses the projection captured at touch-down. Confirmation, measurements and the report must still refer to the current placement when their callbacks complete.

After every accepted reading the app retains the complete ungraded trace, plan and last observed pose. On a pause, camera closure, reset or tracking loss it releases the placement and offers that report for explicit export. The report never restores a placement. Starting over or exiting requires saving or explicitly discarding unsaved readings.

Only saving to a chosen file makes a durable copy. A canceled picker or failed save leaves the report in memory for another attempt. Save before exiting. Force-closing the app or Android reclaiming the process can erase unsaved readings without a prompt.

## Physical acceptance still required

Try both a depth-capable and a plane-only phone. Use the supplied reference room and independently measured checkpoints that the app never used. Include a long off-center run, a clear floor, a near wall, an obstruction, a tabletop and a tracking interruption. Verify scaling stays fixed through a two-finger turn, the guide disappears after tracking loss, and reacquisition requires another deliberate placement. Test light and dark tape, a planned color, a wrong-width strip, glare and a known sideways shift in each direction. Log every refusal, wrong direction and false warning. No visual check should create a graded result. Check the manual report, stopped report and canceled-save cases separately.

## Synthetic checks

`SpatialGuideTest` exercises the ordinary stage transitions, support loss, delayed wall suggestions and direct strip selection without a running camera. `SpatialLayoutTest` checks 500 grip and turn cases, off-screen guidance and sided centerline geometry. `TapeSightTest` exercises 500 simulated strip positions plus color contrast, competing edges, stale frames, missing data and viewpoint changes. These tests use generated sensor inputs. They do not exercise the physical camera or establish field accuracy.

`TwoMarksTest` exercises 1,000 simulated rotations across wide and tall plans. It tests both 3D repeat gaps, all four possible A–B pairs, short spans, midpoint fitting and an off-center outline. A 30 mm sideways miss at B on a 3.048 m span changes the length by less than 0.15 mm. Repeating B catches that miss when the second sighting lands on the mark.

`FloorAimTest` uses the placement matrix to predict a held-out floor point 1.625 m from the center. Its first simulation gives each aim a fixed random offset with 2 mm standard deviation per floor axis and 4 mm independent frame jitter per axis. Of 5,000 paired trials, 4,880 passed on the first window at both targets. Errors on that same subset were

| Simulated observations | Median | 95th percentile |
| --- | ---: | ---: |
| Single observation per target, 0.55 m span | 15.30 mm | 42.11 mm |
| Single observation per target, 2 m span | 7.68 mm | 17.59 mm |
| Filtered, 2 m span | 4.02 mm | 9.33 mm |

A harder simulation uses a 4 mm persistent offset and 8 mm jitter per axis with 0.9 correlation between consecutive frames. All 5,000 pairs qualified within 3 seconds per target at 30 Hz. The 95th percentile wait was 14 frames. The median error was 13.27 mm and the 95th percentile error was 31.06 mm. A separate test shows how even a constant 50 mm bias can pass the stability checks.

These results depend on assumed noise. No device accuracy follows from them. The APK test exercises both ungraded report methods with a bundled script. The camera, file picker, WebView, real tracking drift and physical tape positions still need device tests.
