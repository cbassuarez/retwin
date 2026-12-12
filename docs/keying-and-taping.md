# Keying and taping

How Retwin decides what kind of key to use, which tape edge goes on the mark, how the engine
keeps its accuracy claims honest when the tape is imperfect, and how the tape lanes guide the
person laying out. The engine is in `src/lib/keying.ts` and `src/lib/scene.ts`. The tape catalog,
the advice rules and the lane geometry are in `src/lib/tape.ts`. The lanes are drawn by
`src/app/lanes.ts`.

## 1. Two kinds of key

A **key** is the shape the camera locks to. It defines the key frame that every layout line is
drawn in.

| | Taped key | Exact key |
|---|---|---|
| What it is | A band of tape laid along a marked outline (a square, a ring) | A physical edge that exists identically in the twin and in the room: a fabricated ring, a frame, a door jamb, a corner |
| Edges the camera sees | Two. One sits on the mark; the other is a tape width away | One |
| What is uncertain | Where the hand put the reference edge (σ_hand). The real tape width (label ± tolerance). Edge raggedness | Which side is darker (polarity) |
| Engine model | `style: 'taped'` (default) | `style: 'exact'` |
| What checks it | Band analysis: both edges measured, width estimated, which edge is on the mark tested every frame | Size check: measured size against the nominal size and against the twin (`twinSize`) |

### Decision rules (`recommendKey`)

1. **An exact key exists → use it.** If a rigid feature is shared with the twin and the camera can
   see its edge, key on the feature itself. There is no taping error to carry. Put printed tags
   beside it for scale and a fast first lock.
2. **A shared feature you cannot see well, or cannot cover → trace it with tape.** Butt the tape
   against the feature and lay it on the side that may be covered. In the MBA case (a feature that
   must stay clear and has no camera-visible edge), tape **outside** it with the tape's **inner
   edge** on the feature (`edge: 'inner'`). A physical stop places tape far better than an eye on a
   line (σ_hand ≈ 0.4 mm instead of 0.6–0.8 mm).
3. **Free layout from marks → tape the edge you measured to, and say which.** Lay one tape edge on
   the pencil, chalk or laser mark. Put the tape on the side that is allowed to be covered
   (`keepClear`). The default is tape outside the mark (`edge: 'inner'`).
4. **Never center tape on a line by eye.** That adds 1–2 mm per side of placement error, and
   neither edge is then on the mark. `center` exists for tape that is already down that way.

`recommendKey` also warns when:

- the tape is under 3 px wide on camera (it is not used as a key) or under 6 px (it keys poorly)
- the stock is meant for layout lines rather than keys
- glossy vinyl is going on a glossy surface
- dark tape is going on a dark surface
- the roll is unmeasured, so the label tolerance applies

## 2. Inside, center, outside

`TapeShape.edge` says which edge of the tape sits on the nominal outline. The other edge is a tape
width w away:

| `edge` | Words in the app | κ | Inner edge at | Outer edge at |
|---|---|---|---|---|
| `inner` | Tape outside | 0 | the mark | mark + w |
| `center` | Centered | −½ | mark − w/2 | mark + w/2 |
| `outer` | Tape inside | −1 | mark − w | the mark |

Offsets are along the outward normal. In code this is `EDGE_KAPPA`, and every edge sample carries
`dw` (κ for the inner edge, κ + 1 for the outer edge). `dw` is how far that edge moves per meter of
tape-width error, so 0 marks the reference edge.

Polarity follows from the contrast. For tape darker than the wall, going outward the inner edge
steps light to dark (−1) and the outer edge steps dark to light (+1). `contrast: 'lighter'` flips
both.

## 3. What the engine assumes, and why the claim stays honest

### Reference edge: exact up to the hand

The edge on the mark is placed by hand. The engine models a smooth wobble, σ_hand
(`TapeShape.handSigma`), that is correlated over a length `handCorr` (default 0.1 m; the Monte
Carlo uses 0.15 m, its wobble wavelength). A wobbly key tilts and scales the whole layout. So the
wobble goes into the pose covariance, not only into the point:

- each edge sample moves along its normal by δ(s) ~ N(0, σ_hand²), where s is the arc length along
  the outline;
- both tape edges at the same s ride the same wobble, so the far edge is no independent check on
  it;
- two samples a distance d apart along the outline are correlated by exp(−d²/2ℓ²), with
  ℓ = handCorr/√(2π), so that `handCorr` is the integrated correlation length;
- with v_i the sample's pull on the normal equations per unit δ (from the edge Jacobians at the
  solution), cov += σ_hand² H⁻¹(Σ_ij r_ij v_i v_jᵀ)H⁻¹ (`marginalizeHand`).

Why it is not in each observation's sigma: the pose solver rescales its covariance by the residual
scatter (the a posteriori factor s₀, floored at 0.35²). A correlated error never shows in that
scatter: with and without hand wobble, s₀ was 0.05–0.12 in the simulator, so the floor was in force
either way. An inflated per-sample sigma just gets scaled back out. That was measured: coverage
stayed at 87–89 % with the per-sample inflation. Folded in after the solve, the hand term keeps its
full size.

A check of the model against the renderer's wobble field: the table shows the standard deviation of
each shape mode fitted to the wobble along the 1 ft square (both tape edges, 12 mm sample spacing).
It compares the measured value with the arc-length Gaussian model, and with an earlier block model
(independent blocks of length `handCorr`), both at `handCorr` = 0.15 m.

| Mode | Tape outside (`inner`): measured / Gaussian / blocks | Tape inside (`outer`): measured / Gaussian / blocks |
|---|---|---|
| Translation (m) | 2.96e-4 / 2.85e-4 / 4.83e-4 | 2.86e-4 / 2.95e-4 / 6.72e-4 |
| Rotation (rad) | 1.24e-3 / 1.15e-3 / 2.09e-3 | 1.58e-3 / 1.80e-3 / 4.41e-3 |
| Scale | 7.02e-4 / 6.72e-4 / 7.79e-4 | 1.04e-3 / 9.94e-4 / 1.37e-3 |
| Keystone, per m (the tilt-like modes) | 6.6e-3 / 6.9e-3 / 1.31e-2 | 9.6e-3 / 1.00e-2 / 3.15e-2 |

The Gaussian model matches within about 10 %. The block model was 1.5–3× too wide.

For an exact key, the same term carries the feature's form error against the twin (σ 0.5 mm from
`recommendKey`): a door frame is no straighter than the hand that hung it. `KeyingConfig.handSigma`
defaults to 0, so a shape without `handSigma` gets no hand term.

### Far edge: never trusted exactly

The far edge sits at ref ± w, where w is the roll's real width. A "48 mm" roll is often
47.0–47.6 mm, and that matters: with both edges treated as exact, 0.8 mm of width error is a
0.25 % scale error, about 6 mm at 8 ft. So w is a **nuisance parameter**:

1. **Prior** from the stock: `tapeWidth` (the label) ± `tapeWidthSigma` (default 0.6 mm; calipered
   0.1 mm).
2. **Measurement** each frame from the band. Along the outline, both edges are found in a wide
   window, and a_k and b_k (the inner and outer edge offsets) are fitted with one robust pass.
   The width is the gap between them, with the pose's own scale taken out (below). The data's
   information accumulates over frames, up to a floor (`widthFloor`, 0.15 mm).
3. **Use.** Far-edge samples are moved to the estimated width before matching.
4. **Marginalization.** cov += B σ_ŵ² Bᵀ, where B = ∂pose/∂w is computed numerically (far edges
   moved 0.5 mm, pose re-solved). The pose uncertainty therefore includes "the tape may be a bit
   wider or narrower than we think".

### Raggedness

`TapeShape.edgeRag` (RMS, m) is the short-wavelength roughness of the edge: torn ends, crepe,
slitter wander. It is close to independent from one edge sample to the next, so it adds in
quadrature to each observation's sigma. The stock's `edgeRag` (0.1–0.2 mm) sets it.

## 4. Which edge is on the mark: deciding for the user

The user declares an edge, but the engine checks it every frame (`analyzeBands`,
`scoreEdgeHypotheses`):

- **Model.** The camera's pose may be scaled by λ against the real world. Under hypothesis κ, the
  mean edge offsets from the nominal outline are:
  - d_inner = (λ − 1)ρ + λκw
  - d_outer = (λ − 1)ρ + λ(κ + 1)w

  ρ is the outline's support distance (the radius, or the half side).
- **Independent scale.** The printed tags give λ without using the key: each tag's depth from its
  own corners at its printed size (the closed-form planar pose, refined on the four corners), against
  its depth under the pose. Their σ combines the corners'
  1.5·cornerSigma/sidePx with a print tolerance of 0.2 %.
- **Fit.** Each hypothesis is fitted by Gauss–Newton on (λ, w), with the stock width prior and the
  tag scale prior. A wrong hypothesis needs an impossible width or scale.
- **Posterior.** The declared edge has a prior of 0.8. Evidence accumulates over frames with a
  decay of 0.9 and a cap per frame.
- **Mismatch.** The engine reports a mismatch when, after `edgeVerdictFrames` analyzed frames, the
  declared edge is below 2 % and another is above 98 %. The result says which (`bands[].best`) and
  a flag tells the user: "set as tape outside the mark, but it looks like tape inside the mark (99 %).
  Change the key edge or re-tape." The app offers the one-tap fix.

**When the lock itself is pulled off.** A wrong declared edge does more than give a wrong answer.
The edge search keeps finding the real edges a little off, and step by step it drags the pose
toward them. The result is scaled or shifted away from the surveyed tags, and few edges are found.
So:

1. The engine keeps the tags-only pose (surveyed tags plus gravity).
2. If the edge lock is more than χ²₆(0.99) away from it, or under 30 % of the edges were found, the
   bands are read from the tags-only pose instead.
3. If the accumulated verdict then says the declared edge is wrong (a mismatch, after
   `edgeVerdictFrames` frames), the lock is held on the tags until the user fixes it, and this flag
   is raised: "The tape edges do not fit the declared key edge, so the lock
   is held on the tags alone."

**Exact keys** search both polarities when `exactPolarity` is unknown. Their size check compares
scaleRatio = (1 + A/ρ)/λ_tag with the nominal size and with `twinSize`.

**Contrast.** The band analysis tries tape darker and tape lighter than the wall. If the stronger
one disagrees with the setting, a flag says so.

**Other guards that came out of the Monte Carlo:**

- **Planar flip, with gravity on.** A wall-only key seen obliquely from far away has a mirrored
  pose that fits almost as well. Gravity settles a flip about a horizontal axis, but not one about
  the vertical. So the flip test now runs with gravity too. In one trial the lock had gone mirrored
  (error 300× its 95 % radius); after the fix that trial's ratio was 0.41.
- **Tag paper is masked.** A printed tag's paper edge is a strong edge of either polarity. Edge
  samples within reach of a wall tag (the paper outline plus 0.45 tape widths plus 4 mm, and 3 cm
  more if the tag is not surveyed) are not searched.
- **Tag depth is refined, not closed-form.** On the 84 in MBA circle, seen from 2.4–4.4 m, the
  closed-form planar pose of a 150 mm tag put its depth 10–33 % off (claimed σ 1.5 %). That made the
  band analysis call the inner-taped circle "outer" in 7 of 16 single frames. After refining the tag
  pose on its corners it named "inner" in 16/16, with the tag scale within 1.0 ± 2.5 %.
- **One frame does not overrule the edges.** The lock is held on the tags only on the accumulated
  verdict. A single-frame rule held 2 of 16 MBA trials on a tags-only pose that was itself off, and
  MBA coverage fell from 94.6 % to 87.5 %.
- **First lock on unsurveyed tags.** The tags-only first guess is skipped when a tag in view is
  only hand-placed: it pulled the pose 2 cm off and out of the edge search window. That was the
  cause of "edge found 50 %" in the simulator.

## 5. Lanes: the tape you lay down, at its real width

A layout line is not drawn as a centerline. It is drawn as the **lane** the tape will occupy: the
real width of the chosen stock, on the chosen side (`LaneSide`: inside, outside, left, right or
centered). The line itself is the lane's reference edge.

| Element | Drawing |
|---|---|
| Reference edge (on the line; align the tape edge to it) | Solid, heat-colored by its 95 % radius against the tolerance (green, yellow, red). Dashed where red: don't tape to it yet |
| Far edge (where the other side of the tape will land) | Dashed and neutral. It depends on the roll, not on the key |
| Band | Filled in the stock's color, fainter where the key is less sure |
| Error corridor | Faint, around the reference edge; its half-width is the 95 % radius |
| Centered lane | Both edges dashed, plus a thin heat-colored centerline |
| Open lines | End ticks across the band at both ends |
| Label plate | The line's name, its ±95 % radius, the side and the stock width |

The lane is drawn from the settled pose. The grade (solid or dashed) changes with 10 %
hysteresis, so an edge on a threshold does not flicker.

### During calibration

The key is a lane too. The person tapes the key with the reference edge on the mark (or butted
against the feature) and declares which side the tape is on. While locking, the engine:

- measures both edges
- learns the roll's real width
- confirms, or corrects, the declared side

### During taping

Each layout line shows its lane. Lay the tape so its edge runs along the solid line and its body
covers the band. Where the tape's far edge lands against the dashed far edge is a free check on
the roll width. Where the reference edge is yellow or red, move closer or add tags before taping.

## 6. Tape stock

`TAPE_STOCKS` in `tape.ts` lists real products by family:

- painter's
- masking
- gaffer
- spike
- electrical
- floor marking
- chart tape

Each stock has its width and label, `widthSigma`, `edgeRag`, color, finish, core and roll size,
and uses. Labels are nominal: "1 in" gaffer is really 24 mm, and the catalog stores the real
width.

Sources of width uncertainty (`widthSigma`, 1σ; engineering estimates):

| Source | Typical size |
|---|---|
| Slitting tolerance from label to roll | ±0.5–1 mm on paper and cloth tapes, ±0.2 mm on vinyl floor tape, ±0.1 mm on chart tape |
| Stretch while laying | Crepe paper and vinyl narrow when pulled |
| Lot-to-lot variation | Within the slitting tolerance |
| **Calipered roll** | `measuredStock(widthMm)`: σ 0.1 mm. Caliper a pulled strip in three places and enter the mean |

The family σ values: painter's 0.5 mm, masking, gaffer and electrical 0.4–0.7 mm, floor marking
0.3 mm, chart 0.1 mm.

Where they go:

- `widthSigma` → `TapeShape.tapeWidthSigma` (the width prior)
- `edgeRag` → `TapeShape.edgeRag` (edge noise)
- σ_hand from `recommendKey` → `TapeShape.handSigma`

## 7. Shop taping procedure

1. **Choose the key.** If there is an exact architectural feature, key on it and stop.
2. **Choose the stock.** For the key use matte tape at least 6 px wide at your farthest viewing
   distance: 48 mm at up to 3 m on a phone. It must contrast with the wall. Caliper the roll and
   enter the measured width.
3. **Mark the outline** you measured: pencil, chalk or laser.
4. **Pick the side.** Lay the tape on the side that may be covered. Tracing a feature that must
   stay clear: tape outside it, inner edge against it. Never center on the line.
5. **Lay the reference edge on the mark.** Work in short runs. Butt the tape against a feature when
   there is one. Press the edge down; leave the far edge alone.
6. **Tell the app which side** (tape outside / inside). Lock, walk the arc, and watch the edge
   verdict. If it reports a mismatch, accept the fix or re-tape.
7. **Tag** the wall near the key with printed tags at known size (check the print scale with a
   rule). The tags give an independent scale and a fast first lock.
8. **Tape the layout lines** along their lanes: tape edge on the solid line, body over the band.
   Don't tape where the line is red.

## 8. Test results

Reference results from 2026-12-10. The tape simulation was rerun on 2026-12-12. Simulator: 960×540, 68° horizontal field of view,
pixel noise σ 2.5, 3 frames per trial, gravity σ 0.006 rad, focal error 0.5 %. The simulated camera
has no principal-point or distortion error, so the tape Monte Carlo sets `principalSigma` and
`k1Sigma` to 0.

### `keying.tape.mc.test.ts`

The real tape is 47.2 mm on a "48 mm" label, with ragged edges (0.25 mm, 6 mm wavelength) and hand
wobble (0.8 mm amplitude, 0.15 m wavelength). Coverage is the share of check points (out to 8 ft on
the floor) whose true error lies inside the 95% radius. The [release check](never-events.md#calibration-release-check)
uses the same 180 camera poses per edge and checks the 90–98% band separately for each survey.
All nine runs locked and named the edge correctly on 180/180 poses with zero false alarms.

| Declared = true edge | Survey | Coverage | Median floor error at 8 ft | Width estimate |
|---|---|---:|---:|---:|
| Inner (tape outside) | Exact | 97.91% | 0.440 in | 47.38 mm |
| Inner | Nominal | 97.75% | 0.468 in | 47.37 mm |
| Inner | Noisy | 95.66% | 0.569 in | 47.38 mm |
| Center | Exact | 97.35% | 0.504 in | 47.38 mm |
| Center | Nominal | 97.19% | 0.538 in | 47.38 mm |
| Center | Noisy | 93.98% | 0.638 in | 47.38 mm |
| Outer (tape inside) | Exact | 97.75% | 0.515 in | 47.33 mm |
| Outer | Nominal | 97.43% | 0.528 in | 47.33 mm |
| Outer | Noisy | 94.06% | 0.673 in | 47.32 mm |

The floor median uses the two targets at a horizontal distance of about 8 ft from the key.
It follows the physical target even when a different point cannot be projected.
These errors exceed the 0.25 in field limit. An accurate prediction of the uncertainty
does not qualify the layout for physical use.

**Wrong declared edge.** The test runs six trials for each of the six wrong pairs.
The real edge was named and flagged in 36/36 trials.

**Reference.** The old model trusts the label width. This separate outer-edge diagnostic uses 12 trials.

How coverage moved while the model was fixed (outer unless stated):

| Model | Coverage |
|---|---|
| First run, 14 trials | inner 82.3 %, center 91.7 %, outer 84.7 % |
| Hand wobble as per-sample sigma (scaled out by s₀), 48 trials, seed 202 | inner 88.5 %, outer 87.0 % |
| Same, no hand wobble in the scene, seed 202, 24 trials | 91.4 % |
| Hand term in the pose covariance (blocks), 48 trials | seed 202: inner 97.9 %, outer 95.2 %; seed 101: inner 98.8 %, outer 98.2 % |
| Hand term in the pose covariance (arc-length Gaussian, shipped), 48 trials | seed 202: inner 97.3 %, outer 96.7 %; seed 101: inner 98.5 %, outer 98.8 % |

Coverage from one seed's trials swings by several points: the 7 check points in a trial share one
pose error, so 30 trials are about 30 independent samples, not 210.

### `keying.mc.test.ts` (exact geometry, no tape error)

| Case | Locks | Coverage | Floor error at 8 ft, median (predicted r95 median) |
|---|---|---|---|
| Tutorial square, gravity | 40/40 | 94.2 % (n = 274) | 0.435 in (1.127 in) |
| Tutorial square, settled over 12 frames | 30/30 | 90.4 % (n = 208) | 0.360 in (0.849 in) |
| MBA 84 in circle, surveyed tags, gravity | 16/16 | 94.6 % (n = 112) | 0.102 in (0.568 in) |
| Tutorial square, first lock on a hand-placed tag, no gravity | 20/20 | 100 % (n = 137) | 0.373 in (2.456 in) |

### `survey.test.ts`

A seed tag placed by hand 21 mm, −16 mm and 0.03 rad off, and a new floor tag (id 10), over a
40-frame arc at 960×720:

| Tag | Views | Center error | Angle error | σ | Measured side |
|---|---|---|---|---|---|
| 0 (seed, wall) | 41 | 0.28 mm | 0.015° | 0.80 mm | 149.95 ± 0.37 mm (printed 150) |
| 10 (new, floor) | 40 | 1.08 mm | 0.039° | 3.06 mm | 150.07 ± 0.36 mm |

Locks 40/40. The pose's 95 % radius at the floor tag was 10–22 mm per frame, at the seed tag about
4 mm. The floor tag met < 2 mm in this run. That is not guaranteed: in an earlier run with the same
geometry it was 4.4 mm. The test asserts that it lies inside its own 95 % radius (7.5 mm), which
holds either way.

**Wrong print scale** (seed tag printed at 97 %, 24 frames at 1.6 m): measured 145.56 ± 0.28 mm
against a true 145.50 mm. The flag: "Tag 0 measures 145.6 mm, not 150.0 mm. Check the print
scale."

### `tape.test.ts`

19/19: the catalog, `recommendKey`, lane geometry, the edge model, the exact-key renderer, and
`scoreEdgeHypotheses`.

## 9. API

- `scene.ts`
  - `KeyStyle`, `EDGE_KAPPA`
  - `TapeShape` gains `style`, `tapeWidthSigma`, `handSigma`, `edgeRag`, `contrast`,
    `exactPolarity`, `twinSize`, `twinSizeSigma`, `stockId`
  - `TagPlacement` gains `measuredSize`, `measuredSizeSigma`
  - `EdgeSample` gains `dw`, `anyPolarity`
  - `nominalPolygon`, `outlineSamples`
- `keying.ts`
  - `KeyingConfig` gains `handSigma`, `handCorr`, `widthFloor`, `edgeVerdictFrames`, `edgeDecay`,
    `bandSpacing`, `bandFloor`, `tagPrintSigma`
  - `KeyResult.bands: BandReport[]`
  - `KeyTracker.widthEstimate(shape)`, `resetTapeModel()`, `analyzeBands(...)`
  - `measureEdges` returns `{ obs, reports, used }`
  - `edgeWords(edge)`, `scoreEdgeHypotheses(input)`
- `render.ts`
  - `RenderOptions.tapeWobble`, `TapeWobble`, `wobbleAt(x, y, wobble, seed)`
- `tape.ts`
  - `TAPE_STOCKS`, `stockById`, `measuredStock`, `TAPE_FAMILIES`
  - `recommendKey`, `EDGE_CHOICES`
  - `LaneSide`, `laneGeometry`, `offsetPolyline`, `signedArea`, `planeNormal`, `laneSideWords`
- `lanes.ts`
  - `drawTapeLane(ctx, K, sol, line, opts) => LineStat`, `gradeSticky`, `LaneMemo`
