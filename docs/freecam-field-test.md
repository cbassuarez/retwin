# Free mode field test

`src/lib/freecam.walk.test.ts` measures Free mode on a synthetic room. That room is a labelled stand-in: textured walls, a pinhole camera, no motion blur, no rolling shutter, no auto-exposure. This sheet says what to record on the iPhone to replace it, and how to score the recording.

The recording stays on your computer. Put it in `local-walks/` (git ignores it). Do not commit it.

## Two references, one independent of the phone

1. **ARKit poses.** The recording app saves the pose that ARKit (Apple's visual-inertial tracker) found for each frame. ARKit also drifts, typically about 1% of the path. A result near 1% therefore cannot be told apart from ARKit's own error. Use ARKit for tracked %, losses, relocalization time and the shape of the drift, not to prove drift below 1%.
2. **The key itself (loop closure).** Start and end each walk pointing at the key. When the key comes back into view, Free mode solves it again. The jump between the room's pose just before and the key's pose just after is the drift over the whole walk. It is measured against the taped key, with no ARKit in the loop. Divide it by the path length that ARKit reports.

## You need

- iPhone 17 Pro Max (any iPhone with LiDAR does)
- [Stray Scanner](https://apps.apple.com/app/stray-scanner/id1557051662) (free). It saves RGB video, ARKit poses, IMU and LiDAR depth for each frame. Record3D also works, but its `.r3d` export needs a different reader.
- The taped key and its tags, set up as in [shop-test.md](shop-test.md) steps 1–2
- A room with some texture on the walls (posters, shelves, doors). A bare white room gives the tracker no corners, and ARKit has the same problem.

## What to record

Hold the phone in landscape for every walk. Do not cover the LiDAR or change the lens.

| Walk | What to do | What it tests |
|---|---|---|
| A. Turn away | Point at the key for 5 s. Turn slowly to a side wall (about 10 s). Walk 2 m along the room while you look at the walls (about 20 s). Come back and point at the key for 5 s. | Hand-over from key to room; drift; loop-closure jump |
| B. Blocked lens | As A, but put a hand over the lens for 2 s halfway. | Relocalization time |
| C. Fast turn | As A, but turn from the key to the wall in 1 s. | Gyro prior, LK reach |
| D. Far | As A, from 4 m away from the key. | Error growth with distance |

Record each walk 3 times: 12 recordings. Write the start time of each, and in walk B the time you covered the lens.

## Export

1. In Stray Scanner, open each recording and share it to your computer (AirDrop or Files). Each one is a folder with:
   - `rgb.mp4`: the video (1920 × 1440)
   - `odometry.csv`: `timestamp, frame, x, y, z, qx, qy, qz, qw`. The ARKit camera-to-world pose for each frame.
   - `imu.csv`: timestamp, acceleration and rotation rate (rad/s) in device axes. Check the header line: the column names have changed between versions.
   - `camera_matrix.csv`: the 3 × 3 intrinsics for the full video size
   - `depth/000000.png` …: LiDAR depth, 16-bit, millimetres, 256 × 192
   - `confidence/000000.png` …: 0 (low) to 2 (high)
2. Make the replay frames at the size the app uses (640 wide), in grey:

   ```powershell
   ffmpeg -i rgb.mp4 -vf "scale=640:-2,format=gray" -f image2 frames/%06d.pgm
   ```

3. Put each recording in `local-walks/<walk>-<n>/`.

## Convert the poses

ARKit's camera axes are x right, y up, z back (out of the lens). retwin's are x right, y down, z forward. For each row of `odometry.csv`, with `Rwc` the rotation from the quaternion and `c = (x, y, z)`:

- `F = diag(1, -1, -1)`
- retwin pose: `R = F · Rwcᵀ`, `t = −R · c`

ARKit's world frame is not the key's frame. Find the rigid transform between them (Horn's method on the camera centres) from the frames where Free mode reports *key*. Then score the other frames.

Scale the intrinsics by `640 / 1920` (fx, fy, cx, cy). The LiDAR depth needs the same scale from 256 × 192 to 640 × 480 before the free camera uses it as a `DepthSampler`.

## Score

For each recording, report:

| Measure | How | Target |
|---|---|---|
| Tracked frames | frames in *key*, *room* or *relocalized* ÷ frames with the lens clear | ≥ 90% |
| Losses per minute | changes from tracked to *lost* | ≤ 1 |
| Time to relocalize | walk B: first tracked frame after the lens is clear | ≤ 1 s |
| Drift | loop-closure jump ÷ path (ARKit) | ≤ 1% |
| Drift shape | error added since the key left the view ÷ path, 95th percentile, against ARKit | ≤ 1% (within ARKit's own error) |
| r95 coverage | share of room frames where the camera-centre error (ARKit) is inside the reported 95% radius | 90–98% |

Coverage under 90% means the error the app shows is too small: the lines lie. Over 98% means it is too large: lines go grey or red when they need not. Either result goes back to the tracker, not to this sheet.

## Results

| Walk | Tracked % | Losses/min | Relocalize (s) | Loop jump (cm) | Path (m) | Drift % | Coverage % |
|---|---|---|---|---|---|---|---|
| A1 | | | | | | | |
| A2 | | | | | | | |
| A3 | | | | | | | |
| B1 | | | | | | | |
| B2 | | | | | | | |
| B3 | | | | | | | |
| C1 | | | | | | | |
| C2 | | | | | | | |
| C3 | | | | | | | |
| D1 | | | | | | | |
| D2 | | | | | | | |
| D3 | | | | | | | |
