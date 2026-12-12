# How About earns a trial

The reader has a 3D file and a practical question. Can I use this on my job? The page lets them walk through one room, spot a bad layout and decide what to verify on site before they open the planner.

## One room, three decisions

| Decision | What the visitor can do | Design reference |
| --- | --- | --- |
| Is full scale useful here? | Imagine a chair pulled back or a cart rounding a turn. Scrub along all five walls with the tape roll. | [Walk Your Plans SF](https://walkyourplanssf.com/how-it-works/) makes a life-size floor plan a physical experience. [Packard and Berger](https://academic.oup.com/jcr/article/47/5/787/5873524) studied concrete language in customer conversations. We use familiar actions to explain the benefit. |
| Can I trust the result? | Compare the same room as drawn, shifted and stretched. Pick one corner and hold it across all three views. Check the offset beside the mark. | [Setplot](https://setplot.app/) lets visitors change a scene before committing to a project. [Schroeder and Cenkci](https://link.springer.com/article/10.1007/s10648-018-9435-9) synthesized 58 comparisons of integrated text and graphics. We put the explanation inside the plan when it fits. |
| Can I verify this with my own tools? | Turn the room on the floor grid, download the exact OBJ and try the same file in the planner. | [Shaper Trace](https://www.shapertools.com/en-us/trace) makes the relationship between an object and its outline visible. [Stanford's credibility guidelines](https://credibility.stanford.edu/guidelines/index.html) recommend making claims easy to check. |

## Where the numbers come from

- [The shared example](../src/lib/exampleRoom.ts) contains a 4 m by 2.4 m room with an open front. Its five runs total 9.55 m. That is the length of the centerline before cuts, overlap or waste. The roll size, wall lift and line widths are illustrative.
- [The comparison](../src/app/RoomComparison.tsx) shifts every point by 100 mm. A separate case stretches only the depth by 2% from the back wall. The resulting misses are 0 mm at the back, 29 mm at the 1.45 m return and 48 mm at the front. These are constructed examples. They give no estimate of a phone's accuracy.
- [The phone illustration](../src/app/StepSketch.tsx) shows the four quarter-turn orientations around one fixed point on a 25 cm grid. It needs no sensor access. The [camera placement code](../src/lib/gridSnap.ts) can also align the model with a detected wall.
- [The camera checks](../src/lib/checks.ts) and [physical limit](../src/lib/layout.ts) define the conditions for a pass. A passing result covers the measured locations only. The 6.35 mm ceiling is an acceptance rule. It makes no promise about a job or device.
- [Van der Bles and colleagues](https://pubmed.ncbi.nlm.nih.gov/32205438/) studied the effects of stating uncertainty in five experiments. We used their work as a reason to show limits in context. None of the cited studies measures Retwin's accuracy, conversion rate or reader comprehension.

## Reading and interaction

The hero draws the tape once. Moving the pointer turns the room slightly. Drag along the floor to lay or rewind tape, or tap the roll to play it again. The roll pivots on the strip as it changes direction. A keyboard range supports arrow keys, Home and End. Reduced motion leaves the drawing still until a deliberate adjustment. The [phone scan check](phone-lidar.md) uses the same example in the importer.

We used [Nielsen and Morkes' web writing study](https://www.nngroup.com/articles/applying-writing-guidelines-web-pages/) to separate the main decision from technical detail. Camera criteria and proposed terms expand on request. The current preview, storage and verification guidance stay visible.

[Pretext](https://github.com/chenglou/pretext) measures the caption after the fonts load. [The layout code](../src/app/roomText.ts) fits each line around the magnifier and the return in the wall. On narrow screens it balances the caption below the plan. An English HTML document carries the drawing, all three comparisons, explanations, download and links before hydration. The radio controls work with CSS alone.

## Acceptance

Build with `npm run build` and serve that build with `npm run preview`. With Playwright and Chromium available, run `npm run test:about`. Set `RETWIN_URL` to the loopback preview URL if the port differs from 4173. Set `PLAYWRIGHT_MODULE` to an external Playwright installation if needed.

A useful first-reader test is to ask someone with a file to explain why a wall of the correct length can still miss its marks, identify a check they would make on site and find the example file. These questions still need a human trial.
