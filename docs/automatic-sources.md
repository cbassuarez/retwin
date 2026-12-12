# Automatic source references

A GLB or glTF carries its scene transform. Retwin normalizes recognized OBJ units and up-axis comments before tracing. A unitless OBJ needs a scale decision. An inconsistent declaration stops the import. Wall and circle candidates are ranked locally and compared in their original file coordinates. The camera action becomes available immediately if the layout is unambiguous. For distinct outlines, choose directly on the twin. Equivalent references remain accessible in Advanced settings.

## What appears on the twin

- The default section is 50.8 mm above the inferred floor. Retwin compares it with cuts 5 mm above and below and a wider pair based on observed floor spread. It tests points along each segment at most 5 mm apart. A differing segment is marked in amber. A short return is retained even if its role is uncertain.
- Support from 100 to 1,200 mm helps distinguish tall surfaces from isolated low objects. These objects stay in the plan until you exclude them. **Trace the base** uses sections at 2, 18, 34 and 68 mm to infer the foot of a taper. It requires support for the full closed loop. **Restore section** returns to the measured slice.
- **Check scan dimensions** compares three distances on the section. If A–B is off by more than 6.35 mm, [**Adjust scale using A–B**](phone-lidar.md#adjust-the-model-scale) can apply a uniform correction of up to 5%. A–B alone sets the factor. A–C and B–C must each agree within 6.35 mm after scaling. Retwin cuts the model again at the same physical height and checks the corners and runs before accepting the change. The plan remains preview only. **Restore file scale** undoes the change during import.
- **Compare another scan** tests a second view of the same space. Retwin looks for compatible circular references or wall spans and surrounding overlap, then checks the lengths of matching paths in both directions. It leaves the file scales unchanged. One file cannot certify the other. A source warning follows the plan into the phone apps.

To reproduce the private four-archive check, put each original GLB beside its matching browser-sampled luminance file, for example `11_18_2026-2.glb` and `11_18_2026-2.samples.bin`. Run `RETWIN_SOURCE_SCANS=/path/to/folder npm test -- sourceScans sourceReview`. The two rim-derived floors differed by 15.56 mm in this fixture. Both layouts are previews. The other two files did not supply reliable floor outlines.

## How the model contributes

The [wall and surface rankers](model-card.md) run locally. Wall ordering uses span, room side, corner support, straightness and support at different heights. The surface network orders candidates within the model. Its training used a supplied search radius. Automatic preparation now derives the radius from geometry. The original synthetic ranking scores do not measure this new path. Neither score is a placement probability.

* On clean meshes, Retwin groups connected, nearly coplanar triangles. It fits a circle to two thirds of the exposed vertices, checks it against the unused third, then refits the complete edge. This works even when a triangle fan lies against a larger, flush wall. Vertices must cover at least 300° in the initial fit. This path requires at least 24 boundary vertices and limits the connectivity map to 40,000 near-vertical triangles.
* With no qualifying clean boundary, Retwin ranks vertical patches using an initial radius derived from area. It checks the first three using a robust radial perimeter fit. At least 60% of the angular bins, 200° of coverage and an RMS residual of at most 8 mm are required. Where texture is available, a supported visible ring near the geometric perimeter can refine the selected edge. A circular texture on an unrelated wall is insufficient.
* When two matching faces bound a disk, the proposed reference is the one toward the occupied room. Retwin estimates this side from nearby triangle area. An unresolved side prevents the automatic rim placement. Inspect the selection, particularly with repeated fixtures. The disk face, visible ring and surrounding trim can have different dimensions.
* The model retains its native scale by default. A known face diameter is a separate alternative to the A–B correction. Enter it only for that exact physical edge. This explicitly scales the entire source and changes the reference to that face. One known length cannot resolve directional distortion. The shop height is independent of the source floor.

## Test the floor before saving

In the twin view, open the section settings and choose **Test floor height**. The comparison runs locally on demand. It leaves the selected lines and scale untouched. Retwin shifts the assumed source floor down and up by 10 mm, or half the measured middle 80% height spread rounded up to a whole millimeter if larger. This is a sensitivity test. The shift is a deliberate perturbation and has no statistical confidence level.

For each test, Retwin slices the original transformed triangles again. It samples the included lines at intervals of at most 5 mm, weighting each sample by its share of horizontal length. The percentage reports how much of that length is within 6.35 mm of **any** line in the new section. Added or missing runs can change the ordering, so omissions apply to the original lines only. Counts cover the complete section. A nearby line could belong to another object. Even 100% coverage cannot confirm the original floor or the identity of a feature.

If the result changes, verify the floor independently at the source. For a rim, measure straight down from the chosen center to the original floor and update the source height. Review the new runs before saving. A good camera lock in the shop cannot validate the source height.

## Reproduction and limits

Run the focused tests from the repository root.

```sh
./node_modules/.bin/vitest run src/lib/discoverRims.test.ts src/lib/reference.test.ts src/lib/preparation.test.ts src/lib/boundary.test.ts src/lib/cutSensitivity.test.ts
```

The [reference room](reference-room.md) has two equal circular faces 38.1 mm apart. Resizing only its disk to 63, 71.5, 84, 97 and 105 inches recovered each diameter and the ten signed corners plus floor height within 0.1 mm. Removing the disk or stretching it into an oval left wall alternatives. Reversing the occupied side switched the selected face in a separate fixture. Symmetric occupancy withheld a rim. These checks use generated geometry.

The table records local development checks on the original November archives with saved triangle luminance. The cut was 50.8 mm, the source scale was unchanged and every line was included. A different texture decoder or a changed mesh can change the selected edge.

| Scan | Rim diameter | Face diameter | Floor to center | Runs | Test shift | Length near lower / higher cut |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cave 2 | 2133.38 mm | 2135.87 mm | 1487.73 mm | 16 | ±21 mm | 34.0% / 37.5% |
| Cave 3 | 2132.22 mm | 2183.95 mm | 1503.29 mm | 22 | ±29 mm | 20.9% / 31.0% |

The gallery and unnumbered archives produced no automatic layout. The table uses the rim of each numbered cave. The lower of the two directional coverage scores was 5.07%. The floor estimates and the visibility of the same surfaces can both change this result. Both imports ask which edge to follow. In Cave 2 the face and rim centers are 7.41 mm apart, and one 425 mm run divides into two. In Cave 3 the alternative omits a 202 mm return, even though more than 99% of the rim outline is still covered. These development files have no independent survey of the relevant centers and heights. The percentages describe response to different perturbations. Verify the layout with a separately measured source and the [shop test](shop-test.md) before relying on the physical placement.
