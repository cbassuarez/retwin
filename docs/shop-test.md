# Shop test sheet

This is the field half of the acceptance criteria in [GOAL.md](GOAL.md). The automated tests show that the error bands are honest in simulation. This sheet shows the same on a real wall, with a real phone, measured with a real tape.

Print this page and fill it in with a pencil.

## You need

- iPhone (Safari), charged, with the camera lens cleaned
- Printed tags 0 and 1 at 150 mm (Print tags in the app) and 4 floor tags (10–13)
- A steel tape, a 4 ft level or a laser line, and a plumb bob
- The tape you will lay out with. Measure its width with calipers if you have them.

## 1. Measure the key (before opening the app)

| Measurement | Value | Notes |
|---|---|---|
| Tape width (calipers or ruler, 3 places) | ____ / ____ / ____ | Step 1 Key → Change tape → Measured width |
| Tape outside-to-outside at 0° (horizontal) | ____ | |
| Tape outside-to-outside at 45° | ____ | |
| Tape outside-to-outside at 90° (vertical) | ____ | |
| Floor to key centre, plumb | ____ | Step 1 Key → Floor to key centre |
| MBA install only: cave floor to bezel centre, plumb, measured in the cave | ____ | The two cave scans disagree (65.0 in and 59.8 in). This settles which scan is warped; the Twin step shows both scan and shop values |
| Phone model, iOS version | ____ | |
| Tag 0 black square, measured | ____ mm | Should match the printed size; if not, enter it |
| Tag 1 black square, measured | ____ mm | |

For the 84 in bezel with tape outside: the inside diameter of the tape ring is 84 in nominal. If the three outside-to-outside readings disagree by more than ¼ in, the ring is not round; note it.

## 2. Lock and survey

1. Open the session, choose **Camera**, and enable motion sensors when asked.
2. Hold until the status reads **Key locked**.
3. Walk a slow arc of about 90° around the key, pausing every few steps. Each tag in step 1 Key → Tag map should change from *Seed* to *In map*.
4. Place floor tags 10–13 near where you will tape, then walk past them until they read *In map*.
5. Keep the phone in one orientation (portrait or landscape) for the whole walk: the optical-centre calibration belongs to one orientation. Pause at 6 or more clearly different viewpoints, for a second each.
6. The status plate's Camera row should read *Calibrated* after the walk. Write down both values:
   - focal: ____ ° ± ____ %
   - optical centre: ± ____ px (under 1.5 px is good; still over 3 px means walk wider)

## 3. Held-out checks (at least 5, spread out)

For each check:
- In step 4 Check, pick a line that is **not** part of the key.
- Hold the phone still until locked.
- Measure from the drawn line's centre to the true mark: plumb bob, laser, or a measured offset from a known wall.

| # | Line | Distance from key | Predicted ±95% | Measured miss | Inside? | Grade shown |
|---|---|---|---|---|---|---|
| 1 | | | | | | |
| 2 | | | | | | |
| 3 | | | | | | |
| 4 | | | | | | |
| 5 | | | | | | |
| 6 | | | | | | |

**Pass if:**
- at least 90% of checks are inside the predicted radius
- every line shown green measures within ¼ in

## 4. Stability

| Test | Result | Pass |
|---|---|---|
| Phone on a tripod or wedged still for 30 s: how far does a line label wander? | ____ mm | < 1 mm |
| Walk around the room for 5 minutes, come back: are the same lines still green, and do they still measure within ¼ in? | ____ | yes |
| Cover tag 0 with your hand: the lock holds from the tape and the other tags, or says Searching. It never jumps. | ____ | yes |
| Move tag 1 by about 1 in on purpose: the app flags it as disagreeing and ignores it. | ____ | yes |
| Turn the phone slowly across a green line: the lines go grey and read *hold still to read* while turning (above about 2.5°/s), then regrade within 1 s of stopping. They are never green while visibly sliding. | ____ | yes |
| Hold the phone by hand (no tripod) on a green line for 10 s: it stays graded (does not flicker to grey). | ____ | yes |

## 5. Report

Export the session (step 5 Save → Export) and keep the JSON with this sheet. It holds the tag map, the focal calibration, every logged check and the trust factor. The scans are not in it.
