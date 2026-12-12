# Test a full-size layout against a drawing

On **Import**, open **Advanced settings → Check a reference model**. The app opens [the reference GLB](../public/reference-room.glb) through the normal file loader, worker and section tool. Open the optional drawing to compare dimensions. The file uses meters with Y up. It is rotated, translated and modeled in inches inside a scaled node. Regenerate it with `node training/reference.mjs`.

## Drawing

The disk face is 84 inches across. The source center is 60 inches above the floor. Leave the destination height at 61 inches to test that the shop height can change independently of the section. The footprint is 120 by 96 inches. At a 2 inch cut the small tapered block is 16 inches square. At 4 inches it is 12 inches square. The known face diameter is the only input to the scale correction. The expected floor height and corners are used only to score the output.

Face the wall. The origin is the spot on the floor directly under the circle center. Positive X is right and positive Z is out into the room. Each row gives a corner of the drawing in inches. Close the second run back to G.

| Corner | X | Z |
|---|---:|---:|
| A | −54 | 96 |
| B | −54 | 0 |
| C | 66 | 0 |
| D | 66 | 64 |
| E | 48 | 64 |
| F | 48 | 96 |
| G | −37 | 62 |
| H | −37 | 46 |
| I | −21 | 46 |
| J | −21 | 62 |

Measure these independently in the shop. Space the marks across both axes. Keep them out of the calibration and record the original displayed error before measuring. See the [shop test](shop-test.md).

## Geometry checks

Run `npx vitest run src/lib/reference.test.ts`. The ideal GLB and copies scaled uniformly by +2% and −1.5% must come within 0.1 mm at ten corners and the source height after correction. The larger file starts 60.96 mm too wide. The test also stretches only the depth by 2%. This leaves a 48.77 mm depth error even with a matching diameter. One length cannot correct nonuniform distortion.

For other scans the default preserves the file scale. **Review → Scale, floor and cut → Known face diameter** is available only when a separate fit finds an adequately supported face perimeter. A trusted dimension must describe this exact edge. A visible ring, a surround and the face perimeter can differ. Entering a value switches to the face center and orientation, applies a uniform scale around that center and sets the taped circle. The app records the original diameter and scale. The 5% correction limit avoids silently accepting unit mistakes. Clear the value and update to restore native scale. The floor spread is an area-weighted 10th–90th percentile range on nearly horizontal surfaces within 100 mm of the estimated floor. A wide range can mean slope, clutter or distortion.

## Camera experiment

The table of virtual patterns 2–5 below records the earlier solver for comparison. See **Phone plan and printable tags** for the current build and reproducible camera test.

The simulation projects the ten drawing corners into six noisy frames per view, then intersects the rendered marker ray with the true floor. It uses the live KeyTracker solver and the same five clean frames and three settled frames as the field view. The simulated camera sees the key and tags. It does not render the surrounding room, walk a survey, tape a line or test real hardware. Counts below use only projected points inside the image. Points in one view share errors. The green counts apply the instantaneous threshold before display hysteresis or check history.

Run from the repository root with local dependencies installed.

```sh
./node_modules/.bin/esbuild training/field-accuracy.ts --bundle --platform=node --outfile=node_modules/.cache/retwin-field.cjs
node node_modules/.cache/retwin-field.cjs 20 '.*' landscape 8340
node node_modules/.cache/retwin-field.cjs 20 '.*' portrait 8340
node node_modules/.cache/retwin-field.cjs 20 '^(spread|tight-close)$' landscape 19073
node node_modules/.cache/retwin-field.cjs 20 '^(spread|tight-close)$' portrait 19073
```

The initial camera has 2% focal and 3.84 px optical-center uncertainty. The calibrated cases assume 0.3% and 0.48 px. All cases use radial coefficient uncertainty 0.005. Each 150 mm floor tag has an independent 0.8 mm per-axis map error standard deviation, raised to 3 mm in coarse runs. The close arrangement uses X ±0.30 m at Z 1.70 and 2.22 m. The spread arrangement uses X ±0.85 m at Z 0.50 m and X ±0.65 m at Z 2.10 m. These are test layouts for this room. Landscape and portrait use different distances and aim points. The comparison cannot isolate the effect of orientation.

| Seed and setup | Settled views | Visible corners | Median mm | P95 mm | Green misses / green |
|---|---:|---:|---:|---:|---:|
| 8340 · landscape, initial | 12/20 | 115 | 29.74 | 73.79 | 0/0 |
| 8340 · landscape, calibrated | 9/20 | 88 | 11.80 | 32.89 | 0/0 |
| 8340 · landscape, close | 20/20 | 195 | 2.05 | 8.10 | 0/44 |
| 8340 · landscape, spread | 19/20 | 185 | 1.91 | 5.69 | 0/91 |
| 8340 · landscape, coarse spread | 19/20 | 184 | 2.93 | 7.66 | 1/75 |
| 19073 · landscape, spread | 18/20 | 177 | 1.69 | 6.04 | 0/75 |
| 19073 · portrait, spread | 20/20 | 104 | 2.42 | 11.17 | 0/20 |
| 19073 · landscape, close | 19/20 | 187 | 2.53 | 6.55 | 0/37 |
| 19073 · portrait, close | 19/20 | 100 | 2.24 | 6.38 | 0/3 |

The second seed varies viewpoints and camera errors. The tag jitter and image-noise sequences are shared. The default green target is 6.35 mm. A 95% error readout must be about 5.12 mm or less to qualify, leaving the equivalent of a 99% model radius under the 2D Gaussian assumption. This is a decision margin. Real-world coverage remains unmeasured. In the first landscape close case the old threshold admitted 106 marks with six misses. The new one admitted 44 with none. A coarser map still produced a green miss.

A stationary camera can look convincing at the wrong floor height. For example, an unchanged ray from a camera 1.5 m above the floor to a point 3 m away shifts 10 mm horizontally if the reference floor moves by 5 mm. Confirm the destination height independently. After changing it, resurvey floor tags.

### Phone plan and printable tags

The comparison table uses virtual floor tags 2–5. To test the printable kit, export the unmodified reference room for phone and supply that file as the last argument. The runner checks the ten corners, projects the actual exported coordinates and uses the printed patterns 10–13. Anchor 0 sits above the circle and 1 to its right. Keep tag tops oriented toward the wall on the floor. Place 10 and 11 at X −0.85 and +0.85 m, Z 0.50 m. Place 12 and 13 at X −0.65 and +0.65 m, Z 2.10 m. These are suggested positions for this trial only. The app still needs to measure the floor tags.

```sh
node node_modules/.cache/retwin-field.cjs 20 '^spread$' landscape 19073 reference-room.plan.retwin.json
node node_modules/.cache/retwin-field.cjs 20 '^spread$' portrait 19073 reference-room.plan.retwin.json
```

### Current placement study

The two orientations are pooled by corner observation below. Every view uses the same unmodified phone plan. No corner of the drawing is used as a camera control. The paired column includes only the same camera and corner in both versions. The test uses the same pixel-center convention in both simulated cameras. A separate display test checks the half-pixel conversion to the video element. These numbers exclude any improvement from that conversion.

| Condition | Stable views | Visible marks | Median mm | P95 mm | Matched P95 mm | Over 6.35 mm | Green marks |
|---|---:|---:|---:|---:|---:|---:|---:|
| Original, before | 38/40 | 281 | 2.16 | 8.65 | 8.65 | 29 | 96 |
| Original, updated | 40/40 | 301 | 1.19 | 3.64 | 3.68 | 0 | 124 |
| Fresh, before | 44/48 | 337 | 1.60 | 6.34 | 6.34 | 16 | 136 |
| Fresh, updated | 48/48 | 372 | 1.05 | 3.76 | 3.76 | 1 | 174 |
| Coarse map, before | 37/40 | 271 | 2.70 | 9.32 | 9.32 | 40 | 97 |
| Coarse map, updated | 40/40 | 301 | 2.40 | 6.99 | 6.52 | 18 | 43 |

All the green observations in these rows met 6.35 mm. In the fresh run 262 of the 337 paired marks improved. The updated landscape and portrait 95th percentiles were 4.29 and 3.68 mm. The worst fresh miss was 6.71 mm. The coarser map (3 mm per-axis standard deviation on floor controls) still exceeded the target at the 95th percentile. It now permits fewer green guides. Do not infer a physical success rate from simulated frames.

Rebuild the runner with the command above. The final numeric argument offsets both map jitter and image noise, independently of the camera seed. Set RETWIN_DETAILS=1 to include every scored observation, with zero-based view and corner indices. The output green counts use the same physical tolerance as the app.

```sh
for orientation in landscape portrait
do
  node node_modules/.cache/retwin-field.cjs 20 '^spread(-coarse)?$' "$orientation" 19073 reference-room.plan.retwin.json 0
  node node_modules/.cache/retwin-field.cjs 24 '^spread$' "$orientation" 62291 reference-room.plan.retwin.json 440508
done
```

### What changed

- Floor tags appear compressed when viewed across the room. The detector fits black-square edges on the original grayscale image. A recovered tag needs an exact 36-cell code, contrast against its paper and a dark border.
- For a single circle, approximate start tags provide the initial pose. Once the motion sensor is available, gravity determines the upright direction until measured controls are present. The first five provisional observations cannot rotate the final survey.
- The camera fit uses both surveyed floor and wall controls to correct small optical errors for a still view. The drawing, hit test and 3D overlay share the projection. The fit keeps the prior uncertainty and does not modify saved camera calibration. Free tracking uses its own camera map.
- The floor map gives each printed center a shared placement error. The green threshold stays the same. Changing the map clears previous tracking evidence. Historical checks from an earlier projection are kept for reference and must be repeated for a new pass.

### Automatic survey and an independent check

Run `npx vitest run src/lib/circularSurvey.test.ts`. In two simulated walks the start tags were displaced in opposite directions by up to 22 mm. Camera optics and destination height were exact. The six check locations in this experiment are separate from the ten drawing corners above. The automatic survey recovered all eight floor centers across both walks within 2.21 mm. The 34 visible check marks landed within 2.91 mm. None earned green at this camera uncertainty. Replacing the learned centers with independent readings (1 mm per-axis noise, declared 1.5 mm uncertainty) put all 34 within 2.07 mm, with six green. The two passes retained identical viewing angles, image noise and tag rotations.

For this wall-and-floor setup, open **Advanced → Tag map → Enter a measured tag center** after the camera surveys a print. Keep the measurements separate from any check marks. Use the black square center. Measure from the wall key center for a wall tag, or from the floor point directly below the key for a floor tag. Select the direction separately and use the larger uncertainty of the two axes. Re-survey moved tags. This correction retains the camera's rotation, requires a change of at most 50 mm, and has a minimum uncertainty of 1.5 mm. A full reset removes manual corrections.

Print the scale bar at actual size and measure it. Verify the destination height and the independent check points before trusting tape. An exact model cannot reveal the original cave's absolute scan error, an IMU bias, printer scaling, floor slope or marking technique.
