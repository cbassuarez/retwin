# Retwin never events

Retwin’s output can become a physical mark, an installation decision or a record someone relies on later. A misplaced edge can waste material, leave an unsafe clearance or cause work at the wrong location. A result in Retwin describes a specific set of readings. **No overlay, match, color, report or printout authorizes cutting, drilling, fixing, load-bearing work or a safety clearance.** Before any irreversible work, verify the site, revision, reference, scale, direction and actual positions with independent controls and the responsible person.

## Stop rules

These are release criteria. Reproducing one of the events below blocks acceptance of the affected workflow. Keep the original files, measurements, revision and device information, suspend reliance on the output, and add a test that fails on the incident before restoring the workflow. If an output has left the device, identify and notify its recipients through the project’s established process. Retwin cannot recall paper or copied files.

| ID | The event that must never happen | Response in Retwin | Reproduction or evidence |
| --- | --- | --- | --- |
| 01 | A malformed or mirrored import places a line on the wrong side, at the wrong height or at another scale. | Validate finite meter coordinates, guide identity and surface, tape side and width, reference dimensions, scan transforms and survey consistency before accepting a session. A consistent file can still describe the wrong physical object. | `planSafety.test.ts`, `invariance.test.ts`, `twinfit.mirror.test.ts` |
| 02 | A repeated bay, reflection, unrelated room or single view silently chooses a destination. | Score measured geometry, test competing rigid placements and decline unsupported or ambiguous matches. Request another observation or explicit placement. Never infer a physical pass from a match. | `registration.test.ts`, `training/registration-benchmark.mjs` |
| 03 | A correctly shaped layout shifted as a whole earns clearance from its own camera observations. | Require the measured survey span and explicit independent far-mark confirmation for printed floor tags. Keep manual span checks, Quick Look, WebXR and native observations ungraded. Only independent browser measurements can earn a sampled result. | `floorMap.test.ts`, `roomGuide.test.ts`, shifted-room benchmark |
| 04 | A frozen image, old worker reply, lost anchor or moving camera continues to offer an actionable guide. | Invalidate old frames, require fresh stable tracking, reject disagreeing references and recheck at the tap. Expire live browser frames after 500 ms. Withdraw WebXR guidance on pose or time failure and request exit after a stalled callback stream. Native placement has its own tracking and drift checks. | `fieldFrames.test.ts`, `roomXR.test.ts`, browser and native suites |
| 05 | A photograph, estimated focal length, room-only pose or ungraded AR observation is presented as green evidence. | Keep previews distinct. A photo cannot record a check. An uncalibrated reading cannot qualify as green. Native records contain no graded checks. | `neverEvents.test.ts`, `nativePlacement.test.ts`, browser lock and recovery |
| 06 | A blank measurement becomes a perfect zero, or repeated readings manufacture coverage. | Capture freezes a prediction without a measurement. Require an entered nonnegative miss and independent-mark confirmation. Group repeats by location. A measured zero remains valid and earlier misses stay in the record. | `neverEvents.test.ts`, `field.test.ts`, browser empty and unattested input |
| 07 | A short cluster, an unchecked guide or an unchecked end certifies a larger layout. | Require at least five distinct locations separated by 100 mm, five on the floor if present, at least one reading on every guide and both outer fifths of each axis spanning 400 mm or more on its plane. Require a calibrated green sample on the floor when present. | `field.test.ts`, `neverEvents.test.ts` |
| 08 | A large miss is hidden by a generous prediction, broader tolerance, good average or later zero. | Stop on any current miss over the tightest applicable limit. Enforce the original target, current target and 6.35 mm ceiling. Separately require every reading at 90% or more of sampled locations to fit its frozen bound. Native over-limit misses withdraw guidance and retain the ungraded record for export. | `neverEvents.test.ts`, iOS and Android threshold and repeat tests, report benchmark |
| 09 | Checks survive a change to their camera, job, reference, placement or guide geometry as current evidence. | Bind readings to the field job, plan geometry, reference survey, calibration and check series. A deliberate restart keeps old measurements as history. Earlier files lacking the new evidence may need fresh checks. Tightening or widening a target does not erase a recorded miss. | `field.test.ts`, `transfer.test.ts`, `neverEvents.test.ts` |
| 10 | A late native result, wrong phone copy or changed report is attributed to another plan. | Require plan identity, revision and phone-copy identity across native handoff. Verify report consistency, open returns read-only and flag field or office changes. A returned report has no authority to edit its source. | `nativePlacement.test.ts`, `transfer.test.ts`, packaged bridge tests |
| 11 | A failed job leaves as a fresh check-free phone plan or an isolated printed page appears approved. | Block new plan export while a current failure is active. Preserve report and recovery exports. Put project and revision identifiers on each sheet and a stop warning on each page of a failed record. Mark reported observations and historical readings separately. | `trainingRecord.test.ts`, `neverEvents.test.ts`, `training/browser.mjs` |
| 12 | A stale tab overwrites newer measurements or restores a deleted job. | Serialize per-open writes and compare the saved version inside the same IndexedDB transaction. Watch for other tabs’ commits and recheck when the page returns to the foreground. Reject stale edits and deletes. Preserve a separate backup of local changes before reloading the current record. | `training/storage-browser.mjs` with simultaneous tabs and the same clock tick |
| 13 | A failed save appears complete, leaves a partial scan or erases a file still in use. | Commit files and their references together. Reject missing files, conflicting IDs and metadata mismatches. Release only unreferenced files. Keep confirmation forms open on failure. A backup request needs operator verification. | Chromium storage quota, retry, shared-file and reload tests |
| 14 | A normal field report enrolls a job in training or a changed training record escapes review. | Training export is separate and requires permission against the exact preview. Exclude project names, raw coordinates, notes, camera intrinsics and local IDs from the training record. **Ordinary plans and reports include project information and notes.** Review them before sharing. | `trainingRecord.test.ts`, [training data](training-data.md) |

## What remains observable only in the field

A common offset can preserve every relative distance. In the seeded 250-room test, adding 10 mm to every observation on one axis preserved all 250 matches. All 250 exceeded the 6.35 mm target. The benchmark feeds an independently computed worst-vertex miss back through the native report and checks that review stops. The operator must supply that independent measurement in a real room. No software check can prove a mark was independent, identify a plausible but wrong room with certainty or establish accuracy between samples.

- Establish separate controls from the approved drawing or survey. Keep at least a near point and a distant point out of the fit. Check direction, side, height and a non-collinear point. A matching span alone cannot detect a shared shift or mirror.
- Stop if references move, the camera freezes, the view disagrees with a fixed mark, the revision differs or a reading is out of tolerance. Preserve the failed report. Correct the source of the discrepancy, place again and take a new independent series. Retain the original even when the corrected run passes.
- Checksum and revision comparisons detect inconsistencies. They cannot authenticate authors or defeat deliberate rewriting. Separate offline copies and previously issued sheets require human revision control. A stale tab may display an older plan until a conflict is observed.
- Local storage can be evicted. Unexported native observations are in memory and can be lost on app termination. Export before leaving, reopen the file independently and verify project, job, revision, units, count and worst miss. Keep original scans separately. A backup does not embed scan bytes.
- Test on supported iPhones, Android devices and browsers with interruptions, backgrounding, relocalization, repeated features, a moved tag, poor light, wrong print scale, injected bias, full storage, cancellation and offline recovery. Check printed scale with a physical ruler. Have a first-time operator perform a blinded trial on independently surveyed marks. Record every refusal, false match, worst miss, recovery and unresolved failure. Treat any incorrect green location as a failed field trial.

## Calibration release check

**Synthetic regression, December 12, 2026.** The test used a different set of 60 camera poses for each tape edge. Up to seven targets share a pose error. The original inner-edge result was 203/207 after 30 views and 405/412 (98.30%) after 60. That last result still reproduces on seed 11. Holding the edge and survey assumptions fixed, seeds 12 and 13 give 399/414 (96.38%) and 413/419 (98.57%). The old design confounded viewpoint and edge choice.

The [tape simulation](../src/lib/keying.tape.mc.test.ts) now replays all three original paths for **each** edge. Each of the nine cells below must separately meet the 90–98% coverage band over 180 poses. Each 60-pose block must also satisfy the 90% coverage floor, 90% lock rate, 95% correct edge rate and 5% false alarm ceiling. The test logs the first 30 and full 60 results for each path. The camera solver and its uncertainty settings are unchanged.

| Wall tape edge | Known exact map | Nominal survey, no displacement | Noisy survey |
| --- | ---: | ---: | ---: |
| Inner | 1219/1245 · 97.91% | 1217/1245 · 97.75% | 1191/1245 · 95.66% |
| Center | 1212/1245 · 97.35% | 1210/1245 · 97.19% | 1170/1245 · 93.98% |
| Outer | 1217/1245 · 97.75% | 1213/1245 · 97.43% | 1171/1245 · 94.06% |

The original “exact” condition reported 0.8 mm survey uncertainty even though the tag landed on its intended center. The nominal column retains that condition. The exact control declares zero survey uncertainty. The noisy run samples a 0.8 mm standard deviation on each wall axis once per job, shared by all corners and frames. All three use identical images, gravity readings and focal errors within a pose.

A separate synthetic holdout used 60 poses per edge with seed 20261212, the same offset added to the image noise seeds, and an exact map. Each edge covered 404/417 targets (96.88%), locked and identified the edge on 60/60 poses, and raised no false alarms. These observations are outside the release calculation. Physical acceptance remains open. The 6.35 mm stop applies regardless of the predicted radius.

The browser regression also places an 8 mm miss inside a wider predicted range. It must stop, retain both the earlier and later readings through reload, block a fresh plan without checks and show the miss and the limit on the returned report. Android retains the last accepted readings on camera closure or interruption. iOS preserves the last confirmed record for explicit sharing. Both require a separately saved file for durability.

## Reproduce the software checks

Run from the repository root. The browser scripts use disposable Chromium profiles and Playwright. Set `PLAYWRIGHT_MODULE` to an installed Playwright module if it is outside the project. Serve the production build on loopback for the UI test.

```sh
npm run test:never
npm test -- src/lib/keying.tape.mc.test.ts --maxWorkers=1
npm run train:registration -- --verify
npm run test:registration
npm run build
npm run test:storage
npm run preview -- --host 127.0.0.1 --port 4173
# In a second terminal
RETWIN_URL=http://127.0.0.1:4173 npm run test:browser
```

The focused suite also verifies that the generated native registration code matches its source. Rebuild it with `npm run build:registration` after changing shared geometry or validation. The [registration guide](registration.md) covers native build and host checks. Run the full test suite as well. The simulation, browser and package checks cannot establish physical tracking accuracy, OS file-picker behavior, durability after process termination or site acceptance.

The approach follows the emphasis on preventing foreseeable user errors in [HSE guidance on human failure](https://www.hse.gov.uk/humanfactors/topics/humanfail.htm) and the distinction between systematic effects and uncertainty in [NIST TN 1297, section 5.2](https://www.nist.gov/pml/nist-technical-note-1297/nist-tn-1297-5-combined-standard-uncertainty).
