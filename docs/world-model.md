# Room model from the device (plan)

**Status:** phase 1 is built. The host tests pass on a Mac and the app builds for a device. It is not field-checked. It closes the open criterion in [GOAL.md](GOAL.md) section C: the default world model comes from the device's own room capture. Building it needs a Mac with Xcode and a LiDAR iPhone or iPad (iPhone 12 Pro or a later Pro model, iPad Pro 2020 or later).

The default path is model, tape, camera. The phone builds the room while you walk. Floor plan tools (Pro) refine that room afterward. They never replace it, and the default path never opens them.

## What the phone keeps today

Retwin Field on iOS runs `ARWorldTrackingConfiguration` with horizontal and vertical plane detection and, on LiDAR devices, `sceneDepth`. From that it keeps:

| Input | Where | What it becomes | Limits |
|---|---|---|---|
| The floor plane under the crosshair | `FieldTracker.roomModel` | The support polygon for `GridSnap` | One plane's boundary. It grows slowly and has gaps beside furniture |
| Vertical planes | `FieldTracker.walls`, `WallTrack` | Walls that block, and walls seen from 3 or more positions that can align a snap | Only flat, plane-detected walls |
| Horizontal planes 0.09 m to 2.2 m above the floor | `roomModel` (`elevated`) | Blockers (tables, platforms) | Only flat tops that ARKit found as planes |
| High-confidence depth returns 0.09 m to 2.2 m above the floor | `CameraSamples.floorSamples`, `ObstacleMap` | Advisory blockers | 10 cm cells, forgotten after 4 s |
| All of the above, on approval | `FieldRoom` | The 2D outline saved with the report (up to 64 floor polygons and 192 wall segments) | No objects, no ceiling, no doors |

Nothing uses ARKit scene reconstruction or RoomPlan. The room that the phone has seen is thrown away after 4 s for obstacles and on every rescan for everything else.

## What Apple gives, and what it does not

| Source | Devices | What it gives | Use in this plan |
|---|---|---|---|
| Plane detection | All ARKit devices | Planes with boundary polygons and a class | Keep. It is the fallback, and the floor plane stays the height reference |
| `sceneDepth` | LiDAR | Per-frame depth and confidence | Keep for the tape detector and the center check |
| `sceneReconstruction = .meshWithClassification` | LiDAR | `ARMeshAnchor` chunks fused over time: vertices, faces, normals and a class for each face (floor, wall, ceiling, table, seat, door, window, none) | **Phase 1.** The default room model |
| RoomPlan (`RoomCaptureSession`) | LiDAR, iOS 16 and later. A shared `ARSession` needs iOS 17 | A parametric room: straight walls with height, doors, windows, openings, floors and objects as labeled boxes (table, chair, sofa, bed, storage and more) | **Phase 3.** The inference layer |
| Gaussian splat | None in Apple's frameworks | Appearance, not measured geometry | Not planned. See [Later](#later) |

The deployment target is already iOS 17.0 ([project.yml](../native/ios/project.yml)), so every API above is available on a LiDAR device.

## Rules that do not change

1. **The device builds the room.** No default step asks for a floor plan, a drawing or a mark. Floor plan tools are Pro, and they only refine this model.
2. **Unknown is not clear.** Each floor cell is *floor*, *blocked* or *unknown*. Only *floor* supports a placement. A hole in the mesh stays unknown. This is the rule that `ObstacleMap` already states: "An empty cell says nothing about clearance."
3. **Guidance only.** The room model never changes the plan scale, the tape drawing, the floor height or the camera calibration.
4. **Evidence stays tied.** If the room model under an approved placement changes (a new blocker, or the floor goes unknown), the placement is withdrawn, the same as when a floor or wall anchor goes away today.
5. **Bounded.** The grid, the chunk count and the work per update have fixed caps. The main actor never waits on mesh work.
6. **Stays on the phone.** The raw mesh never leaves the device in phase 1. A report that you share carries only the 2D outline, as it does today.
7. **No LiDAR, no change.** Devices without scene reconstruction keep today's behavior exactly, and today's tests keep passing unchanged.
8. **Never Pro.** The room model, its blockers and its warnings are part of the default path.

## Phase 1: scene mesh as the default room model (built, not field-checked)

On 2026-12-12, `native/ios/Tests/check.sh` passed on a Mac (Swift 6.2, Xcode 26.0.1), and `RetwinField` built for a device without signing. The field checks under [Acceptance](#acceptance) need a LiDAR iPhone.

### Capture

`FieldTracker.start()` sets `config.sceneReconstruction = .meshWithClassification`, or `.mesh` where only that is supported. Plane detection and `sceneDepth` stay on. RealityKit occlusion stays off: floor mesh noise of 1 cm to 2 cm would hide guides that lie on the floor.

### Copy out, then build off the main actor

- `session(_:didAdd:)` and `session(_:didUpdate:)` only note which `ARMeshAnchor`s changed. Twice a second, on a tracked frame, `flushMesh` copies the newest geometry of up to 64 changed anchors into plain `MeshChunk { id, vertices, faces, kinds }` values in world space. No Metal buffer outlives the callback.
- A `RoomBuilder` actor applies the chunks and returns an immutable `RoomModel` snapshot. The tracker keeps only a newer revision.
- `session(_:didRemove:)` removes the chunk. The room model lives as long as the tracking session: a withdrawal or a pause keeps it, and `start()`, `stop()` and `rescan()` drop it.
- The accepted floor height comes from the floor plane under the crosshair. If it changes by more than 3 cm, the builder rebuilds the model from its chunks.

### `RoomModel.swift` (pure Swift, no ARKit)

- **Floor cells.** 5 cm cells in world X and Z, capped at 401 × 401 cells (about 20 m × 20 m) around the first floor point. A cell is floor when its center lies on a face that is within about 25° of level (normal Y above 0.9), has class floor or none, and lies within 3 cm of the floor height. A cell that is partly seen stays unknown. A continuous floor mesh leaves no gaps.
- **Blocking surfaces.** Every face except ceiling is clipped to the band from 0.09 m to 2.2 m above the floor: the same heights as `CameraSamples` and the raised planes. The clipped part is kept as exact triangles in 0.5 m buckets, not as cells. A wall does not grow by a cell width, so a wall snap keeps its 8 cm clearance. A rounded wall base below 0.09 m does not reach into it.
- **Per-chunk storage.** An update replaces only that chunk's cells and triangles. A removal clears only them.
- **Walls.** Faces of class wall are grouped by direction (2° bins, with the two neighbors), then split by distance along the group's mean normal where the gap is more than 4 cm, and along the wall where the gap is more than 0.3 m. Each run of 0.3 m or longer becomes a `Wall` seen once. Mesh walls block, print and stop a snap from jumping through a partition. They never align a snap: only plane walls seen from 3 or more positions do that. `RoomModel.adding` drops a mesh wall that repeats a plane wall within 5 cm and 3°.
- **Floor outline.** The outer edge of the connected floor under the placement, then other floor areas of 1 m² or more, simplified to 5 cm. Holes under furniture are not kept: a saved floor shows coverage, as a plane boundary does today.

### `GridSnap` change

`GridSnap` has an optional `mesh: RoomModel?`. This replaces the planned `FloorSupport` protocol: it is smaller and leaves the plane code untouched.

- **Support.** The floor plane **or** the room model can support a placement. The room model supports it when every cell under the footprint, plus a half-cell margin, is floor. A cell that the plane polygon covers also counts.
- **Blockers.** Every source blocks: raised planes, walls, depth returns, and the room model's triangles inside the footprint plus 4 cm.
- With no room model, `GridSnap` gives the same answers as before.

`confirmedSupport` keeps its center raycast against the floor plane, which catches a tabletop above the floor. When the room model covers the whole footprint, it skips the four corner raycasts, because the floor plane is often smaller than the floor that the mesh has seen.

### What you see

- The start instruction on a LiDAR device is "Walk slowly. Show the floor around the work area."
- The diagnostics line adds "Room model: 14.2 m² of floor".
- "Show the floor under the whole outline." still appears when the footprint reaches unknown floor.
- The floor grid still draws over the plane under the crosshair. Drawing it over the known floor cells is phase 2.

Add **room model** to the term list in [writing.md](writing.md): "What the phone builds of this room from the camera and the depth sensor." Do not use *mesh*, *splat* or *scan* for it in user text. **Scan** stays the 3D file that you load.

### Saved report

On a LiDAR device, `FieldRoom.floors` starts with the room model's floor outlines and `FieldRoom.walls` adds its walls. The report format does not change, so the web, Android and [privacy.html](../public/privacy.html) need no change. Labeled objects (tables, seats) in the report wait for RoomPlan labels in phase 3.

### Files

| File | Change |
|---|---|
| `native/ios/Retwin/RoomModel.swift` | New. `MeshChunk`, `RoomModel`, `RoomBuilder` |
| `native/ios/Retwin/GridSnap.swift` | Optional `mesh`: support from the plane or the mesh, blockers from all sources |
| `native/ios/Retwin/FieldTracker.swift` | `import Metal`, scene reconstruction, `MeshChunk` copy, `flushMesh`, `dropRoom`, `usableRoom`, `roomModel`, `confirmedSupport`, `fieldRoom`, diagnostics |
| Six `Localizable.strings` | Two new strings, in six languages |
| `native/ios/Tests/main.swift`, `Tests/check.sh` | Host tests. `RoomModel.swift` joins the `swiftc` list |

### Host tests (no device)

Synthetic mesh chunks in `Tests/main.swift`:

1. A 4 m × 5 m room with a table. Floor cells under the table stay floor, the table blocks, and the walls block at the footprint edge.
2. A 50 cm hole in the floor mesh stays unknown. Only the plane fallback can cover it. A snap never reaches into it.
3. A slanted wall base below 0.09 m does not block past 5.5 cm.
4. A wall split across two chunks gives one 4 m segment within 1 cm. A repeated plane wall is not added twice.
5. The floor outline is the 4-corner room edge and fits `FieldRoom`.
6. A snap with mesh support and no floor plane moves off the table and stays within 1.05 m. Without either, there is no snap.
7. A chunk update and a removal change only that chunk. Floor faces of another class, or 5 cm above the floor, are never floor.
8. A 40 m floor keeps about 20 m × 20 m, 600 chunks keep 512, and invalid vertices and faces are ignored.

## Phase 2: show and hold the room model

- Draw the floor grid over the known floor cells, so that unknown floor shows only the camera image. That is how you see where to walk.
- An approved grid placement already rechecks `GridSnap` on each tracked frame. With phase 1, a new blocker in the room model under the outline withdraws it with "The floor no longer supports the placement." Field-check that people who walk through the outline do not withdraw it too often.

## Phase 3: RoomPlan as the inference layer

This is the "push it further with model inference" step. RoomPlan gives straight walls, openings and labeled objects that a mesh alone does not.

- Run `RoomCaptureSession(arSession:)` on the same `ARSession` for a short, guided room capture before placement. Use our own status line, not `RoomCaptureView`.
- End it with `stop(pauseARSession: false)`, then run our world tracking configuration without `.resetTracking`, so that the room stays in the same coordinates.
- `CapturedRoom` walls become wall candidates that are straight and seen from many positions by construction. They can align a snap after they pass the same drift checks as plane walls. Labeled objects become outlines in the report.
- Verify on a device that the coordinates and the existing anchors survive the change of configuration. If they do not, run RoomPlan first and register its result to the mesh by its walls (`Registration.propose` already does wall matching).

The Pro floor plan tools attach here. "I am in this kind of room" becomes a prior for the room capture. An uploaded plan of the room registers to the `CapturedRoom` walls.

## Phase 4: Android

ARCore has no scene mesh. The same three-state grid can be built from the ARCore Depth API, so that the room is kept and not forgotten after 4 s. That is a separate plan for `RoomSensing.java`. It shares the cell rules above, not the code.

## The web

iPhone Safari has no WebXR, no LiDAR and no ARKit data. Android Chrome has WebXR plane detection and depth, but no mesh. On the web the room model arrives in the report as the outline and the object outlines.

So the room model needs native code on iPhone. The App Clip shows the website and presents ARKit to the page through its own bridge (`native/clip`, `src/lib/nativeXR.ts`), so the room model has to cross that bridge to reach the web camera.

## Acceptance

- GOAL section C: the criterion is met when phase 1 ships, the host tests pass on a Mac, and these field checks pass on a LiDAR iPhone:
  1. In an empty room, the floor grid covers the visible floor after 30 s of walking. Saved walls are within 30 mm of tape measurements at two corners.
  2. A placement that overlaps a table is refused.
  3. A black or reflective floor patch stays unknown. The app asks you to show the floor and never places on it.
  4. Put a box under an approved outline. The placement is withdrawn.
  5. A 10-minute session has no "Camera stalled" withdrawal and stays under the cell and chunk caps.
  6. On an iPhone without LiDAR, every step behaves as it does today.

## Open decisions

1. **The App Clip bridge.** Decided: iPhone goes to an App Clip opened from the QR handoff, plus a thin parent app. Both show the website, with ARKit underneath through `native/clip/Shared/XRBridge.swift`. That project does not compile `FieldTracker.swift`, `GridSnap.swift` or `RoomModel.swift`, so it does not get the room model yet. Choose the shape before either side builds it: raw mesh chunks to the page (WebXR detected meshes), or a room summary that `RoomModel` builds on the phone (floor cells, blocking outlines, walls). `RoomModel.swift` is pure Swift, so the App Clip can compile it as it is.
2. **Occlusion.** Phase 1 leaves it off. A later step can draw an occluder only from mesh faces more than 0.09 m above the floor, so that furniture hides the guides and the floor does not.
3. **Mesh walls for alignment.** Phase 1 uses mesh walls to block and print, not to align a snap. Phase 3 RoomPlan walls are the better candidates.
4. **Price.** None. The room model is never Pro.

## Later

- **Appearance capture.** A splat or a textured room adds how the room looks, for review on the web. It does not add the measured geometry that placement needs, and Apple does not offer it. It would be a separate capture and processing pipeline.
- **The room model as the scan.** Export the room model as USDZ (`MDLAsset`) to load on the web as a source. That turns "take a scan with your LiDAR" into the first step of a plan, not only the check at the end.
