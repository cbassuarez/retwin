# Retwin reference ranking

Retwin proposes an alignment from a local 3D scan. The operator can correct it before saving a layout. Two small neural networks order candidate walls and rim surfaces. The mesh fitter, camera solver and independent tape checks decide what can be measured.

A separate [registration model](registration.md) estimates observation variance during room placement. It trains and ships independently from these two rankers.

## What the models learned

| Model | Supervision | Network input |
|---|---|---|
| Wall | The complete exterior wall in a simulated room, with both ends ordered toward the interior. A match requires both endpoints within 25 mm of the generator coordinates. | Length, relative length, side balance, connected corners, support at three heights, straightness |
| Rim surface | The circular panel among five simulated surfaces including a square, larger wall, clipped panel and strip. | Relative area, centroid shift, radial area fractions, radius spread, angular coverage and roundness |

The 25 mm threshold identifies the intended edge during training. It is not the field tolerance. The rim model ranks planes before looking for a circle. It never predicts the circle diameter, scale, center, orientation or error radius.

Each network has eight inputs, eight tanh units and a linear output, with 80 learned parameters. Training uses the [RankNet pairwise loss](https://www.microsoft.com/en-us/research/publication/learning-to-rank-using-gradient-descent/) and stochastic gradient descent. For every positive and distractor in the same scene, minimize `log(1 + exp(score_negative - score_positive))`. Use 24 epochs, learning rate `0.022 / sqrt(epoch)`, seed 61124 and the first epoch with the highest validation top-one count. Both selected epoch 1. Scores order alternatives within a scan. They are not calibrated probabilities.

The seeded generators in `training/` use [domain randomization](https://arxiv.org/abs/1703.06907) for dimensions, pose, sampling, missing regions and clutter. Each model uses 1,600 scenes for training, 300 for validation, 500 for testing and 500 for stress testing. The disjoint seed ranges start at 1, 10001, 20001 and 30001. All candidates from one scene stay together. The wall model used 7,911 positive–negative pairs and the surface model used 6,400. No private scans enter the optimizer.

## Reproduced results

Counts show first-choice matches out of 500 new simulated scenes per row. Extraction failures count as misses. The wall baseline equally weights relative span, side balance, corner support and average support at three heights. The surface baseline sums area match, angular coverage and roundness.

| Task | Geometry rule | Trained first choice | Trained top three |
|---|---:|---:|---:|
| Wall | 478 | 489 (97.8%) | 498 |
| Wall with more noise and tall partitions | 473 | 487 (97.4%) | 499 |
| Circular surface | 497 | 500 (100%) | 500 |
| Circular surface with heavier dropout and clipping | 233 | 428 (85.6%) | 500 |

The longest wall alone scored 287 and 282. The surface test always contains a disk and a larger wall, so the largest-area rule is intentionally weak. The geometric baseline is the more useful comparison. The wall results test ranking before runtime eligibility checks. The surface results start from segmented patches. Neither measures end-to-end room success. These synthetic scenes share generator families. Unseen buildings, unusual features and operator intent can all change the result.

## Earlier known-diameter experiment on supplied files

The measurements below used the 84 inch configuration. See [automatic source references](automatic-sources.md) for current measurements using model-derived radii. These two runs use different selection rules.

The four November archives were development checks. A visual inspection of the projected mesh showed that a plausible diameter in scan 2 belonged to texture on the opposite wall. That finding informed the geometry checks, so these files cannot serve as a fresh real-world test set. The revised surface model ranked the expected plane first on all three named MBA fixtures.

| File | Result in guided setup |
|---|---|
| 11_18_2026-1.zip | The gallery face has a rim near 84.05 in. Insufficient room-side and floor evidence. No automatic floor plan. |
| 11_18_2026-2.zip | Diameter 83.99 in, floor to center 58.82 in, fit residual 6.63 mm. The two-inch section yielded 14 runs. |
| 11_18_2026-3.zip | Diameter 84.14 in, floor to center 60.43 in, fit residual 6.42 mm. The two-inch section yielded 24 runs. |
| 11_18_2026.zip | No reliable supported alignment. The app offers manual alignment or another scan. |

A two-inch section can intersect furniture, surface gaps or both sides of a thin wall. Inspect each run and exclude unwanted lines. The 1.61 in disagreement requires a plumb measurement at the source. Assigning the same target-room height cannot resolve it. Rim residual describes scatter around the fit. It cannot establish the center error or a quarter-inch guarantee.

## How a recommendation is accepted

Automatic preparation estimates the radius from a connected boundary or patch geometry. The following criteria describe the older known-diameter path for the 84 in installation. It checks an independently fitted circular perimeter across 144 angular sectors. A texture circle must agree with the center of a supported perimeter within 20 mm. The automatic path also checks diameter within 1%, residual at most 8 mm, at least 200° coverage, wall orientation, floor and room side. The operator checks the plan. Otherwise the wall search considers level segments at least 0.9 m long with support at two higher sections. Missing floors, uncertain sides and close scores prompt review. Advanced settings retains manual references, arbitrary rim diameters and practice mode.

## Reproduce locally

1. Install the repository dependencies. Run `npm run train -- --verify` to compare the trained weights and metrics with both JSON artifacts. Run `npm run train` to rewrite them deliberately. Training runs on CPU and uses no external service.
2. Run `npm run dev` and visit `/training/fixtures.html` on the local server. Open each of the three numbered ZIPs separately. Save the samples in the ignored `local-twins/` directory. Files include private spatial information. The helper is excluded from the production build.
3. Run `npm test -- preparation.test boundary.test twinfit.scan twin.keyframe.scan`. Without the three fixtures, six tests skip. Run `npm run build` for the production app. Both weight files are bundled for local use.
4. Import each original ZIP through the guided setup. Check which surface was selected, compare dimensions, inspect the traced runs, save, reload and choose **Send plan**.

## Next independent test

Ask a surveyor or installer to mark the intended wall endpoints or rim, floor height, room side and independent check points before showing the predictions. Hold out whole sites and all repeat scans of each site. Compare the frozen models with the same geometry rules and report wrong-surface rate, abstention, extraction failures, top-one and top-three results, and the measured miss. Keep accepted defaults separate from independent labels.

Physical acceptance remains open. Apply the [field measurement criteria](GOAL.md#current-field-measurement-criteria) to the current job. Check every guide and both outer fifths of each floor or wall axis spanning at least 400 mm. Use at least five distinct floor locations for floor work, otherwise five wall locations. At least 90% of grouped locations must have every reading within its original displayed 95% radius. Include a calibrated reading that qualifies as green under the original and current settings, on the floor for floor work. Record all misses. Every measured miss must meet the tightest of the limit at capture, the current limit and 6.35 mm (¼ in), regardless of grade. A passing [shop test](shop-test.md) covers only the sampled locations.
