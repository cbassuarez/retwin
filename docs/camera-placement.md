# Camera placement

The web camera and local **Preview placement** share a controller, a snap solver and a Three.js renderer. The preview has a fixed simulated room. It supplies no survey evidence. Immersive placement needs WebXR hit testing and a DOM overlay. Retwin Field continues to receive tape plans without the source scan.

## What people should feel

Keep the tape and the target still while the user compares the twin with the room. Motion should explain which control responded and when the next action is safe. The interaction follows Apple's [augmented reality](https://developer.apple.com/design/human-interface-guidelines/augmented-reality) and [motion](https://developer.apple.com/design/human-interface-guidelines/motion) guidance.

| Action | Response |
| --- | --- |
| Look across the floor | The first stable observation establishes a level grid. A nearby wall can orient it. Its quarter-meter divisions stay fixed as the twin moves. The grid fades in over 300 ms. |
| Pull the miniature out of the tray | The miniature follows the finger for the first 80 screen pixels of lift. The full-size preview appears at a valid snap. Tapping the miniature or choosing **Preview on grid** gives the same starting suggestion. |
| Grab visible geometry | Preserve the grip at pickup. The model moves directly between checked positions. A hole in a mesh remains open for a floor gesture. Gaussian picking tests the projected ellipse. |
| Drag the target or the floor | A loupe shows the projected guide above the finger. Floor drags aim 66 pixels above contact. The target keeps its initial grip. The XR loupe redraws the grid without copying the camera feed. |
| Cross a snap boundary | Pulse only the ring for 120 ms. Leave the tape at its actual coordinates. No glide between nodes, bounce or scale animation. |
| Tap the eye or hold it for 300 ms | A tap toggles visibility. A hold temporarily reverses it. Release returns to the previous amount. A full fade takes 235 ms and reverses from its current value. Scrubbing the slider is immediate. The tape, target and placement grid stay put. |
| Change tape | Before lock, the new bands must fit at the same snap. After lock, test them at the tracked position and angle without snapping again. Keep the anchor, appearance and active run. A successful change clears the old tape readings. A rejected change leaves the original roll and readings in place. |
| Release in a blocked area or cancel | Restore the prior preview or tray. A drag cannot commit a layout. With hit testing alone, 500 ms without a level return withdraws the floor. Wait for a fresh stable reading. Losing the viewer pose resets placement. |
| Lock position | Require a settled snap and a recent floor observation near the center. Keep the model and its chosen opacity fixed in the room. Remove the grid and show the steady-phone reminder. Highlight one tape run at a time. Any newly detected obstruction that invalidates the lock withdraws it. |
| Edit placement | Retire the anchor, its pending callbacks and tape readings. Restore the checked snap and appearance for repositioning in the same tracking session. A reset or tracking failure invalidates that session’s placement. |

Reduce Motion skips the fades and pulse. Arrow keys nudge the focused preview, Enter or Space selects a suggestion and Escape cancels a drag. A placement preview cannot certify a physical distance. Unobserved obstacles can still exist.

## Walk around, then tape

**Lock position** freezes the chosen pose and keeps the twin visible at the selected opacity. The camera can move independently. The live view uses a tracked anchor when available and labels a fallback local preview when it cannot obtain one. The model stays responsive to visibility and layer controls. On smaller solids with matching Gaussian data, tape behind the solid is drawn faintly. Hiding the twin reveals the entire guide.

**Start taping** dismisses the transition. For a hands-free check, aim at a straight section with both edges visible and leave the phone on a stable surface or tripod. The local offset appears in the transition and the dock. **Check tape** dims the virtual band for comparison. A correction arrow points from the physical tape toward the planned centerline for offsets of at least 5 mm. The reading never updates the anchor.

- Single-view estimates require at least seven agreeing reads over at least 800 ms. The spread must stay within 2 mm, with camera displacement within 6 mm, rotation within half a degree and sampled patch movement within 8 mm of the current sample.
- Multi-view estimates require three or more reads over at least 200 ms with over 25 mm of viewpoint change. The same physical section must remain observable.
- These thresholds control when to show an estimate. They do not establish absolute accuracy. The number is the local lateral distance from the observed tape center to the planned band center, subject to tracking, floor, tape-width and image error. Check critical dimensions independently.
- The check uses camera pixels from the same XR view, separate from the virtual overlays. No raw camera access means visual comparison only. Replacing the tape, losing the edges, editing the pose or changing runs clears the observation history. Desktop simulation never supplies measurements.

## Splat contrast in placement

The room map stores geometry. To see the current lighting, Retwin samples the camera behind the placed model. It projects up to 1,024 representative splat centers from the current pose, then samples up to 64 occupied screen cells. This excludes the virtual grid, tape and model. The studio preview samples its background photo with the same crop as the visible room.

Retwin compares the mean OKLab distance from those colors to blueprint blue and citron. The first sample sets the tint. Live placement checks at most four times per second, including after lock. A switch takes two consecutive readings with a lead of at least 0.035. If camera access is unavailable, the last choice holds, with blue as the initial fallback. Camera samples stay on the device and are cleared after scoring.

The tint applies to mesh splats, Gaussian splats and uncolored points. It keeps the shading and opacity of the splats. RGB point clouds, model thumbnails, Surface, Wireframe and tape retain their own colors. No source attributes or room measurements change.

## Source fidelity

- A mesh opens in **Splat** with deterministic area sampling. Only this approximation has a 160,000-sample cap. Surface and Wireframe use the original triangles.
- Captured points keep their positions and available vertex colors. A separate depth pass for RGB clouds resolves the front samples before fading. Point primitives in a mixed GLB take precedence over synthetic dots. Its mesh remains available for picking in the mesh styles and for calculating a tape plan.
- Point-only PLY, vertex-only OBJ, GLB points and binary SPLAT can open locally for a visual preview. Use **Pin preview** to hold the visual in place and walk around it. A visual pin carries no tape, readings or saved plan. Its source orientation and scale remain unverified.
- [32-byte SPLAT](https://github.com/antimatter15/splat/blob/main/convert.py) and [Gaussian PLY](https://github.com/graphdeco-inria/gaussian-splatting/blob/main/scene/gaussian_model.py) use the supplied orientation, three scales, opacity and base color. The renderer sorts within each layer. It caps point sprites at 96 pixels and uses the constant color coefficient for Gaussian PLY. Higher-order directional lighting is outside this implementation.

## Repeatable checks

From the repository root, run the following with Playwright available. `RETWIN_TEST_PLY` is optional. To exercise the real scan, set it to the local path of [Open3D's PCL fragment](https://github.com/isl-org/open3d_downloads/releases/download/20220201-data/fragment.ply). An independent reader compares every XYZ value and recovered RGB byte in the draw buffers against all 196,133 original points.

```sh
npm test -- splatContrast cameraInteraction gaussianHit xrTape roomXR pointImport cameraTwin gridSnap spatial xrRoom
npm run build
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

In a second terminal, run `node training/camera-browser.mjs`. It exercises desktop and touch input, both themes, reduced motion, live tape replacement, visual-only imports, rollback, comparison, lock and reset. The XR tests supply simulated poses.

## Proposed device trial

Give ten first-time users a tapeable scan and a marked area in a real room. Ask them to place the model, inspect the bare tape and lock the intended position. Aim for at least nine independent completions within one minute, zero unintended locks across interruptions or invalid drops, and no pose changes caused by a visibility toggle. Repeat on a hit-test-only phone and a plane-capable phone, including low light, wall edges and a doorway. Record frame time during dense drags and after prolonged use. Measure actual tape error separately against independent references. This trial is still open.
