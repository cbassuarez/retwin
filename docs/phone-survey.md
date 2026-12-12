# One phone capture against a laser survey

Retwin imported a furnished room from an iPhone at its original scale. At the default cut, 6 of 24 comparable spans agreed with the survey within 6.35 mm. Another 16 locations lacked adequate survey support. Keep this layout **preview only**. A uniform scale change cannot bring all 24 lengths into tolerance.

These are exploratory results for one room. They include differences in visibility, reconstructed surfaces, floor estimates and alignment. An obstacle can become the outermost visible edge where a wall is missing. The largest discrepancy does not establish a sensor error. This comparison cannot establish a general phone accuracy, validate a camera pose or replace [field acceptance](GOAL.md).

## What changed for an import

The Honka OBJ contains 42,865 triangles. Retwin found 34 tape runs totaling 32.99 m. Floor heights varied by 32.4 mm between the area-weighted 10th and 90th percentiles of near-horizontal surfaces around the detected level. This is a spread in the mesh, with no known physical cause. It is neither a calibrated uncertainty nor a correction to subtract.

The previous wall check sampled just 5 mm above and below the 50.8 mm cut. It missed sensitivity that the rim check looked for. The wall check now also tests half the observed spread, here ±16.2 mm. The optional **Test floor height** uses ±17 mm after rounding up.

| Same input, same section | Fixed ±5 mm | With measured variation |
| --- | ---: | ---: |
| Runs with at least one sensitive segment | 17 of 34 | 34 of 34 |
| Sampled length without a match in every probe within 6.35 mm | 5.38 m | 21.64 m |

The check changes the warning and the highlighted segments. It leaves all vertices in place. A change in height can expose a real step or taper. Remeasure the base at the same station, check for a change of level, then recapture the wall and floor together from another direction. See [source checks](phone-lidar.md) for scale and repeat-capture checks.

At the primary survey band, the narrow probe highlighted at least one endpoint segment on 6 of 18 out-of-tolerance spans. The wider probe highlighted 16 of 18. It also highlighted all six spans inside tolerance, compared with zero previously. The two remaining unmarked spans fell short by 26.0 mm and 7.0 mm. These flags indicate sensitivity to height. Neither color certifies a length.

## Where the floor needs a check

The [inspection grid](../src/lib/floorHeights.ts) chooses two areas from phone data before reading the survey. It starts with the largest height difference among supported centers at least two cell widths apart. That deliberately targets a possible problem. The pair does not estimate typical error.

| Floor observation | Phone mesh | Laser survey |
| --- | ---: | ---: |
| A relative to its own floor | −16.60 mm | −5.55 mm |
| B relative to its own floor | +29.75 mm | +1.56 mm |
| Rise from A to B | 46.35 mm | 7.10 mm |
| Middle 80% spread across 76 comparable centers | 33.95 mm | 8.89 mm |

The locations are 4.53 m apart. Subtracting A from B cancels each file’s vertical origin. The rises differed by **39.25 mm** using unrounded values. The three registration seeds reproduced this difference to the displayed precision. A vertical shift of the whole file cannot resolve it. Physical objects, the export, tilt, registration and local reconstruction errors can all affect the readings.

The 9 × 13 grid used 0.5 m squares. The phone supplied 78 usable centers. For each, take the median survey height within a horizontal radius of 50 mm and within 100 mm of the laser floor. Require ten points and a 10th to 90th percentile spread no greater than 12.7 mm. A had 50 points and B had 80. One other disk was empty and one mixed heights too widely. The 76-center comparison weights each common center once. The initial 32.4 mm warning instead weights nearby triangle centroids by area.

The runner also tests what would happen if Retwin leveled the room. In the phone file alone, select upward faces with normal Y above 0.95 and centroids within 80 mm of the dominant −1.165 m band. Fit a plane to the 4,694 centroids by area, then repeat ten times with Huber weights and a 6.35 mm threshold. Rotate the plane normal upright about its intercept, recut 50.8 mm above the plane and use the same 24 survey spans without refitting the registration.

The fitted tilt was 0.271°. All 24 spans remained measurable, but 15 absolute differences grew by over 0.01 mm. The median rose from 24.66 to 25.36 mm. Only 7 of 24 were within 6.35 mm. The trial is exploratory. Retwin preserves the original orientation and asks for independent measurements.

## Data and method

The [MuSHRoom study](https://arxiv.org/html/2311.02778v2#S3) describes the iPhone 12 Pro Max capture with Polycam and the separately registered FARO Focus 3D X130 tripod scans. The [dataset authors](https://github.com/TUTvision/MuSHRoom) describe the Polycam mesh as a visualization in a different frame from the poses. We test that export as an ordinary user file. We use their downsampled survey points directly. This is a Retwin experiment outside the official benchmark.

1. Open the long-capture OBJ without textures, treating one unit as a meter. Retwin still asks the user to confirm units in Setup. Trace all runs on the first wall reference. Transform the outline back to file coordinates.
2. Align upper surfaces only. Use triangles entirely above file Y = −0.45 m and survey points above Z = 0.7 m. Sample 24,000 points by triangle area. Search 36 initial yaw angles, then refine translation and yaw against local survey planes. Hold scale and tilt fixed. No floor or evaluation slice enters this registration.
3. Use each capture’s own floor. Estimate the laser floor by the median Z in the Honka floor band from −50 to +100 mm. The phone floor after upper registration was 23.9 mm higher. This includes alignment error. Slice the survey 50.8 mm above its floor with a ±5 mm band.
4. Compare outermost horizontal intersections on a 200 mm grid. Test 25 X spans at −Z stations from −2.4 to +2.4 m and 15 perpendicular spans at X stations from −1.4 to +1.4 m. For each survey end, look within 100 mm either side of the station. Require an extreme within 150 mm of the corresponding survey-wide 1st or 99th percentile, then at least five points within 25 mm of that extreme straddling the station. Use their median. Retain every attempted station in the output.
5. Score the absolute difference in lengths. At −Z = 0 the phone outline spans 4.1380 m and the survey spans 4.1675 m. At −Z = 1.0 m the lengths are 4.1661 and 4.1645 m. For each pair, calculate which multipliers would give agreement within 6.35 mm. The intersection of these intervals is empty. No multiplier was applied.

| Survey half-band | Scored of 40 | Within 6.35 mm | Median absolute difference | 95th percentile | Largest |
| --- | ---: | ---: | ---: | ---: | ---: |
| 3 mm | 17 | 5 | 25.8 mm | 145.4 mm | 256.6 mm |
| 5 mm | 24 | 6 | 24.7 mm | 238.7 mm | 262.3 mm |
| 10 mm | 29 | 10 | 17.0 mm | 253.9 mm | 274.5 mm |

The three band widths include different subsets. Repeating the upper fit with seeds 7281, 7282 and 7283 on the same pair yielded 24 scored spans and 6 within tolerance each time for the 5 mm band. Median differences ranged from 24.64 to 24.67 mm. These simulations test registration sensitivity on one file pair. Adjacent spans share surfaces. Further testing needs independent rooms, operators and physical marks.

## Reproduce locally

Use Xuqian Ren’s [iPhone archive](https://zenodo.org/records/10230733) and [survey archive](https://zenodo.org/records/10222321) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The measurements above are derived from those files. Keep the archives and generated output outside the repository. The runner verifies both extracted files by SHA-256. Use a Python environment with NumPy and SciPy. The recorded run used Python 3.14, NumPy 2.4.2 and SciPy 1.18.1.

```sh
# From the Retwin root, set HONKA to the folder containing both archives.
tar -xOzf "$HONKA/honka_iphone.tar.gz" room_datasets/honka/iphone/long_capture/polycam_mesh/textured.obj > "$HONKA/honka.obj"
tar -xOzf "$HONKA/honka_mesh_pd.tar.gz" room_datasets/honka/gt_pd.ply > "$HONKA/gt_pd.ply"
PYTHON=python3 node training/phone-survey.mjs "$HONKA" > "$HONKA/report.json"
```

The [importer runner](../training/phone-survey.mjs) calls production geometry code. The [survey script](../training/phone-survey.py) contains the dataset-specific registration, station selection and scoring. The JSON retains both endpoints, the highlighted segments at each crossing, the sign of each length difference and the grid comparisons. The separate leveling trial appears under `levelingTrial`. It never changes the production results.
