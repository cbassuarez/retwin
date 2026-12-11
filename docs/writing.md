# Writing the interface

All text that a user reads in retwin follows ASD-STE100 Simplified Technical English (STE).
Most users read it on a phone, in a shop, with tape in one hand, and some read English as a second language.

The word choices here are checked against the STE writing rules. They are not yet checked against the official STE dictionary. Words that the dictionary does not approve are listed below as technical names or technical verbs for this project.

## Rules

| Text type | Rule |
|---|---|
| Procedure (an instruction) | Start with the verb. One instruction in each sentence. 20 words maximum. Put a condition before the instruction ("If the lines are red, move closer."). |
| Description | 25 words maximum. Put the topic first. |
| Label | A noun or a verb. Noun clusters of 3 words maximum. |
| Warning or caution | Give the instruction first, then the risk. |

In all text:

- Use the active voice.
- Do not use *-ing* forms, except in technical names ("masking tape", "floor marking tape").
- Do not use *should*, *may*, *could* or *would*. Write what is true, or write an instruction.
- Do not use contractions, *e.g.*, *etc.* or semicolons.
- Use one word for one concept. Use the words in the list below, not their synonyms.
- Show each number with its unit.

## Term list

| Use | Meaning | Do not use |
|---|---|---|
| **key** (noun only) | The shape or feature that the app aligns the view to. Taped or a real feature. | "key" as a verb |
| **align**, **alignment** | To find, or the result of finding, where the phone is relative to the key. | key (verb), lock, locked, keyed |
| **Aligned** / **Not aligned** / **Almost aligned** / **Alignment held** / **Alignment lost** | The status names. | Key locked, Searching, Settling, Holding |
| **start tag** | Tags 0 and 1, which you put near the key. They start the alignment. | seed tag |
| **floor tag** | Tags 10 and higher, which you put near the work. | |
| **tag map** | The measured positions of all the tags. | map (alone), survey |
| **measure** (a tag) | To find the position of a tag. | survey, re-survey |
| **scan** | The 3D file that you load. | mesh (in user text) |
| **twin** | The scan, aligned in this room. | |
| **tape line** | A line that you put tape on. | lane |
| **solid line**, **dashed line** | The drawn line for the tape edge, and the drawn line for the far edge of the tape. | |
| **95% error** | The distance from the drawn line that holds the true position 95 times in 100. | error band, error radius, accuracy |
| **tolerance** | The green and yellow limits for the 95% error. | budget |
| **error scale** | The factor, learned from tape checks, that multiplies every 95% error. | trust factor |
| **tape check** | One measurement from a drawn line to the true mark. | |
| **design size** | The size on the drawing. | nominal size |
| **focal length**, **camera centre** | The camera values that the app calibrates. | focal (alone), principal point |
| **camera calibration** | The app measures the focal length and camera centre while you move. | self-calibration |
| **key axes** | x to the right of the key centre, z out from the wall. | key frame |
| **motion sensors** | The phone gyroscope and accelerometer. | IMU |
| **tolerance colours** | Green, yellow, red. Always with a word or a shape, never colour alone. | grades |

## Technical verbs for this project

These verbs are not in the STE dictionary, but tape work needs them: **tape** (put tape on), **calibrate**, **export**, **import**, **print**, **scan**.
