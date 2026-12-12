# Optional field examples

In Check, expand **Optional training example**. Retwin creates a separate local download for field error studies. No example is uploaded or added to a backup, phone plan or report. Exporting a report, buying a license and accepting a placement give no training permission.

1. Obtain two random eight-digit hexadecimal codes from the study coordinator. Reuse the site code for every scan, visit and job at that site. Reuse the camera family code across devices in the same family. Keep the mapping separate from examples. Avoid names, addresses and hardware serial numbers. The codes are pseudonyms and can link records.
2. Choose the outcome yourself. For a measured example, use a survey or independently established marks. Each mark must predate the prediction and stay out of the registration solve. If that is uncertain, skip the measured export. A failed placement and a refusal to propose a placement are separate operator reports. Neither supplies a numerical miss.
3. Inspect the exact JSON preview. Confirm authority, privacy review, independent evidence where applicable and permission for training and evaluation if shared. Download only if all apply. Closing the form clears the entries. Review any separate transfer with the study coordinator. Keep a separate record of permission, scope, retention and withdrawals. A file alone cannot verify these.

## What the numbers mean

The file records the setup type, camera calibration flag, group codes, outcome and evidence type. Measured examples contain the original predicted and displayed radii, the green limit at capture, measured miss in millimetres and whether each point is on the floor. All checks for the current setup and calibration are grouped by nearby location. Repeats stay together, including missed predictions and measured zeros. Old checks from a different setup are excluded.

Names, notes, session identifiers, timestamps, positions, camera parameters, scan files, video and tag maps stay out. These examples can compare measured misses with predicted error bounds. Estimating refusal rates requires a complete study log of all attempts. The examples cannot teach a visual detector which wall or corner was correct. The model training command does not read these files.

## Audit partitions offline

Keep records outside the repo. Assign whole sites and camera families to partitions before tuning. Records sharing either code must stay together, including indirect connections through other records. If that leaves one connected group, collect independent sites with other camera families before evaluating generalization.

Run from the repository root with one flat directory of JSON examples per partition. The third directory is optional.

```sh
node training/audit-records.mjs /path/train /path/test /path/validation
./node_modules/.bin/vitest run src/lib/trainingRecord.test.ts
```

The audit requires nonempty partitions. It checks the field allowlist, grouping codes, numerical bounds, source of evidence and separation of site and camera family codes. It exits nonzero for leakage or invalid records. It prints only counts or the offending partition and file number. It cannot detect incorrectly assigned codes or authenticate a survey. Check the study ledger before using any data. Report measured coverage, failures and abstentions separately.
