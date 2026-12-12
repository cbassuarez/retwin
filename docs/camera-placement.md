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
| Change tape | Recut the bands in the same reference frame. Keep the position and angle only if the new footprint still fits and the same snap wins. Otherwise keep the original roll. |
| Release in a blocked area or cancel | Restore the prior preview or tray. A drag cannot commit a layout. With hit testing alone, 500 ms without a level return withdraws the floor. Wait for a fresh stable reading. Losing the viewer pose resets placement. |
| Lock position | Require a settled snap and a recent floor observation near the center. Fade the model and remove the grid. Highlight one tape run at a time. Any newly detected obstruction that invalidates the lock withdraws it. |

Reduce Motion skips the fades and pulse. Arrow keys nudge the focused preview, Enter or Space selects a suggestion and Escape cancels a drag. A placement preview cannot certify a physical distance. Unobserved obstacles can still exist.

## Source fidelity

- A mesh opens in **Splat** with deterministic area sampling. Only this approximation has a 160,000-sample cap. Surface and Wireframe use the original triangles.
- Captured points keep their positions and available vertex colors. A separate depth pass for RGB clouds resolves the front samples before fading. Point primitives in a mixed GLB take precedence over synthetic dots. Its mesh remains available for picking in the mesh styles and for calculating a tape plan.
- Point-only PLY, vertex-only OBJ, GLB points and binary SPLAT can open locally for a visual preview. Without a verified surface, scale and floor they cannot lock, invent tape or create a saved plan.
- [32-byte SPLAT](https://github.com/antimatter15/splat/blob/main/convert.py) and [Gaussian PLY](https://github.com/graphdeco-inria/gaussian-splatting/blob/main/scene/gaussian_model.py) use the supplied orientation, three scales, opacity and base color. The renderer sorts within each layer. It caps point sprites at 96 pixels and uses the constant color coefficient for Gaussian PLY. Higher-order directional lighting is outside this implementation.

## Repeatable checks

From the repository root, run the following with Playwright available. `RETWIN_TEST_PLY` is optional. To exercise the real scan, set it to the local path of [Open3D's PCL fragment](https://github.com/isl-org/open3d_downloads/releases/download/20220201-data/fragment.ply). An independent reader compares every XYZ value and recovered RGB byte in the draw buffers against all 196,133 original points.

```sh
npm test -- cameraInteraction gaussianHit roomXR pointImport cameraTwin gridSnap spatial xrRoom
npm run build
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

In a second terminal, run `node training/camera-browser.mjs`. It exercises desktop and touch input, both themes, reduced motion, live tape replacement, visual-only imports, rollback, comparison, lock and reset. The XR tests supply simulated poses.

## Proposed device trial

Give ten first-time users a tapeable scan and a marked area in a real room. Ask them to place the model, inspect the bare tape and lock the intended position. Aim for at least nine independent completions within one minute, zero unintended locks across interruptions or invalid drops, and no pose changes caused by a visibility toggle. Repeat on a hit-test-only phone and a plane-capable phone, including low light, wall edges and a doorway. Record frame time during dense drags and after prolonged use. Measure actual tape error separately against independent references. This trial is still open.
