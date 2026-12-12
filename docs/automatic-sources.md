# Automatic source references

Open a model in metres with Y up. Retwin looks for straight wall bases and circular faces. Review the proposed origin, room side and diameter in the plan. If more than one feature fits, compare the alternatives in Advanced settings. A wall can still be useful when a disk is missing or its occupied side is unclear.

## How the model contributes

The [wall and surface rankers](model-card.md) run locally. Wall ordering uses span, room side, corner support, straightness and support at different heights. The surface network orders candidates within the model. Its training used a supplied search radius. Automatic preparation now derives the radius from geometry. The original synthetic ranking scores do not measure this new path. Neither score is a placement probability.

* On clean meshes, Retwin groups connected, nearly coplanar triangles. It fits a circle to two thirds of the exposed vertices, checks it against the unused third, then refits the complete edge. This works even when a triangle fan lies against a larger, flush wall. Vertices must cover at least 300° in the initial fit. This path requires at least 24 boundary vertices and limits the connectivity map to 40,000 near-vertical triangles.
* With no qualifying clean boundary, Retwin ranks vertical patches using an initial radius derived from area. It checks the first three using a robust radial perimeter fit. At least 60% of the angular bins, 200° of coverage and an RMS residual of at most 8 mm are required. Where texture is available, a supported visible ring near the geometric perimeter can refine the selected edge. A circular texture on an unrelated wall is insufficient.
* When two matching faces bound a disk, the proposed reference is the one toward the occupied room. Retwin estimates this side from nearby triangle area. An unresolved side prevents the automatic rim placement. Inspect the selection, particularly with repeated fixtures. The disk face, visible ring and surrounding trim can have different dimensions.
* The model retains its native scale. Enter a known face diameter only for that exact physical edge. This explicitly scales the entire source and changes the reference to that face. One known length cannot resolve directional distortion. The shop height is independent of the source floor.

## Test the floor before saving

On Review, open the section settings and choose **Test floor height**. The comparison runs locally on demand. It leaves the selected lines and scale untouched. Retwin shifts the assumed source floor down and up by 10 mm, or half the measured middle 80% height spread rounded up to a whole millimetre if larger. This is a sensitivity test. The shift is a deliberate perturbation and has no statistical confidence level.

For each test, Retwin slices the original transformed triangles again. It samples the included lines at intervals of at most 5 mm, weighting each sample by its share of horizontal length. The percentage reports how much of that length is within 6.35 mm of **any** line in the new section. Added or missing runs can change the ordering, so omissions apply to the original lines only. Counts cover the complete section. A nearby line could belong to another object. Even 100% coverage cannot confirm the original floor or the identity of a feature.

If the result changes, verify the floor independently at the source. For a rim, measure straight down from the chosen centre to the original floor and update the source height. Review the new runs before saving. A good camera lock in the shop cannot validate the source height.

## Reproduction and limits

Run the focused tests from the repository root.

```sh
./node_modules/.bin/vitest run src/lib/discoverRims.test.ts src/lib/reference.test.ts src/lib/preparation.test.ts src/lib/boundary.test.ts src/lib/cutSensitivity.test.ts
```

The [reference room](reference-room.md) has two equal circular faces 38.1 mm apart. Resizing only its disk to 63, 71.5, 84, 97 and 105 inches recovered each diameter and the ten signed corners plus floor height within 0.1 mm. Removing the disk or stretching it into an oval left wall alternatives. Reversing the occupied side switched the selected face in a separate fixture. Symmetric occupancy withheld a rim. These checks use generated geometry.

The table records local development checks on the original November archives with saved triangle luminance. The cut was 50.8 mm, the source scale was unchanged and every line was included. A different texture decoder or a changed mesh can change the selected edge.

| Scan | Rim diameter | Face diameter | Floor to centre | Runs | Test shift | Length near lower / higher cut |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cave 2 | 2133.38 mm | 2135.87 mm | 1494.14 mm | 14 | ±21 mm | 32.9% / 38.1% |
| Cave 3 | 2132.22 mm | 2183.95 mm | 1518.07 mm | 19 | ±28 mm | 15.3% / 26.7% |

The gallery and unnumbered archives produced no automatic layout. Cave 3 showed a warning about disagreeing edges. These development files have no independent survey of the relevant centres and heights. The percentages describe response to different perturbations. Verify the layout with a separately measured source and the [shop test](shop-test.md) before relying on the physical placement.
