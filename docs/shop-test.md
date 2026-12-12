# Shop test sheet

Use this sheet for a physical trial of the [field measurement criteria](GOAL.md#current-field-measurement-criteria) with the shared wall reference. Physical acceptance remains open. Record the result even when the camera cannot align.

Print this page and fill it in with a pencil.

## You need

- iPhone (Safari), charged, with the camera lens cleaned
- Printed tags 0 and 1 at 150 mm (Print tags in the app) and 4 floor tags (10–13)
- A steel tape, a 4 ft level or a laser line, and a plumb bob
- The tape you will lay out with. Measure its width with calipers if you have them.

## 1. Measure the key (before opening the app)

| Measurement | Value | Notes |
|---|---|---|
| Tape width (calipers or ruler, 3 places) | ____ / ____ / ____ | Advanced settings → Change tape → Measured width |
| Tape outside-to-outside at 0° (horizontal) | ____ | |
| Tape outside-to-outside at 45° | ____ | |
| Tape outside-to-outside at 90° (vertical) | ____ | |
| Floor to key center, plumb | ____ | Advanced settings → Floor to key center |
| MBA install only · Original cave floor to bezel center, plumb | ____ | Record the measurement before viewing the estimates. Use the cave side. The projection clearance and bezel-to-screen gap are on the gallery side. |
| Phone model, iOS version | ____ | |
| Tag 0 black square, measured | ____ mm | Should match the printed size; if not, enter it |
| Tag 1 black square, measured | ____ mm | |

For the 84 in bezel with tape outside, the inside diameter of the tape ring is 84 in nominal. If the three outside-to-outside readings disagree by more than ¼ in, record the disagreement before continuing.

For a phone capture, keep the [original room measurements](phone-lidar.md) separate from the destination checks below. Record the three landmarks and the cut height, then compare the two lengths and diagonal. Any dimension used to adjust the scan is excluded from its independent evaluation.

## 2. Lock and survey

1. On the phone, select **Import session** for a transferred plan. Check **Advanced settings** against the actual wall, tape and printed tag size. Select **Field** and enable motion sensors when asked.
2. Hold until the status reads **Aligned**.
3. Walk a slow arc of about 90° around the key, pausing every few steps. Each tag in Advanced settings → Tag map should change from *Start tag* to *Camera*.
4. Place floor tags 10–13 near where you will tape, then walk past them until they read *Camera*. If you have an independent measurement, use **Enter a measured tag center**. The state changes to *Manual*. Keep your check locations separate from these tags.
5. Keep the phone in one orientation (portrait or landscape) for the whole walk. The optical-center calibration belongs to one orientation. Pause at 6 or more clearly different viewpoints, for a second each.
6. The status plate's Camera row should read *Calibrated* after the walk. Record both values.
   - focal: ____ ° ± ____ %
   - optical center: ± ____ px (under 1.5 px is good; still over 3 px means walk wider)

A [dimensioned GLB](reference-room.md) provides an independent layout for a shop trial when the original room has no survey. Keep the trial separate from any claim about the physical size of the original room.

## 3. Held-out checks (at least 5, spread out)

Establish independent marks from the drawing or survey before placement. Keep them out of the alignment. Cover every guide. For each floor and wall axis spanning at least 400 mm, check both outer fifths. Use additional rows as needed.

Repeat these steps for each check.
- Pick a held-out mark. Space distinct locations at least 100 mm apart. Use at least five floor locations for a plan with floor work, otherwise five wall locations.
- Hold the phone still until **Aligned**. Tap the white ring at the point. Check the captured prediction and the selected line. If the view stays unstable, move to one side and reacquire.
- Measure the miss at that point with a plumb bob, laser, or measured offset from a known wall. Enter the actual distance, including zero, and select **Record check**. Do not replace a missed prediction with the later adjusted value.

| Mark ID | Line | Distance from key | Displayed 95% radius | Measured miss | Inside? | Grade shown |
|---|---|---|---|---|---|---|
| ____ | | | | | | |
| ____ | | | | | | |
| ____ | | | | | | |
| ____ | | | | | | |
| ____ | | | | | | |
| ____ | | | | | | |

Use one row per reading. For a repeat, capture a new reading and reuse the mark ID on this sheet. Retwin groups a reading with the first location whose original mark is less than 100 mm away in 3D, even on intersecting guides. Repeats never move that original mark.

**All conditions must hold for the sampled points to pass.**

- The current job, setup, placement, camera calibration and check series match the readings. The app reports no setup or file issue.
- The distinct locations, guides and ends meet the coverage requirements above.
- At least 90% of locations are inside their bounds. Count a location as inside only when every reading there fits its own original displayed radius.
- At least one calibrated reading qualifies as green under both the original and current settings. Use a floor reading if the plan includes floor work.
- **Every measured miss** is within the tightest of the limit at capture, the current limit and 6.35 mm (¼ in). Stop on an excessive miss regardless of grade, even if it fits the prediction. Preserve the failed report before making corrections.

Locations inside ____ / ____ · Worst miss ____ mm · Limit for that reading ____ mm · Result ____

## 4. Stability

| Test | Result | Pass |
|---|---|---|
| Phone on a tripod or wedged still for 30 s: how far does a line label wander? | ____ mm | < 1 mm |
| Walk around the room for 5 minutes and return. Are the same lines still green and all misses within the limits in section 3? | ____ | yes |
| Cover tag 0 with your hand: the lock holds from the tape and the other tags, or says Searching. It never jumps. | ____ | yes |
| Move tag 1 by about 1 in on purpose: the app flags it as disagreeing and ignores it. | ____ | yes |
| Turn the phone slowly across a green line: the lines go gray and read *hold still to read* while turning (above about 2.5°/s), then regrade within 1 s of stopping. They are never green while visibly sliding. | ____ | yes |
| Hold the phone by hand (no tripod) on a green line for 10 s: it stays graded (does not flicker to gray). | ____ | yes |

## 5. Report

Export the session (step 5 Save → Export) and keep the JSON with this sheet. It holds the tag map, the focal calibration, every logged check and the trust factor. The scans are not in it.
