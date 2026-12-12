# How the Retwin articles lead into the planner

The audience has a plan or a scan and needs to make a decision in a real room. The first useful outcome for Retwin is a visible outline that someone can inspect. Opening setup is only a step toward that outcome.

## What earned a page

| Search question | What the reader gets on the page | Next step |
| --- | --- | --- |
| [How can I walk through a floor plan at full scale?](../src/app/reading/walkthrough.ts) | Compare tape, floor projection and phone AR. Run the same route twice to identify the tightest turn. | Try the actual room import, even with no file. Readers with only a PDF have a manual method. |
| [How do I see my 3D model in my room?](../src/app/reading/model.ts) | Decide whether a viewer is enough. Identify the files needed for GLB, glTF, OBJ or ZIP and verify a known size. | Open the planner to select a file, or jump to the file instructions. |
| [Why does a LiDAR scan disagree with the room?](../src/app/reading/scan.ts) | Compare measured and scanned distances, distinguish scale from distortion, and see how a misplaced outline can have matching lengths. | Check the source inside the planner. Corrections remain previews. |
| [How do I use Retwin?](../src/app/reading/howTo.ts) | Follow seven steps from the shared sample through placement, independent checks and backup. | Open the sample in one click or download the same OBJ. |

Choose new topics when the reader faces a different decision or failure mode. Different rooms, furniture and trades can share a method. Put a concrete test or diagram in the article where it earns its place. Keep the headings specific enough for someone to find the answer on a phone.

## Basis for the decisions

[Google Search Central](https://developers.google.com/search/docs/fundamentals/creating-helpful-content) asks whether a reader can accomplish the task and whether a page adds original value. The scan article lets someone check the relative differences in their own dimensions before importing anything.

[Ahrefs’ product-led content guide](https://ahrefs.com/blog/product-led-content/) prioritizes problems where the product has a natural role in the answer. [Grow and Convert’s SaaS case study](https://www.growandconvert.com/seo/all-in-one-saas-seo-case-study/) supports evaluating specific problems by the customer actions they produce. These are directional sources. Retwin has no conversion baseline from this work.

The [Walk Thru Plans comparison](https://www.walkthruplans.com/blog/how-to-visualize-floor-plan-before-building) covers different visualization methods. [ZeroXR’s phone workflow](https://0xr.space/m/how/view-a-house-or-interior-3d-model-in-ar-on-a-phone) addresses readers who have a model already. [Polycam’s as-built workflow](https://poly.cam/blog/how-to-capture-as-built-drawings-with-polycam-iphone-lidar-for-aec) follows a scan through a practical deliverable. Retwin’s own controls, supported formats and limits come from the implementation in this repository.

## How to judge the result after publication

1. Review each canonical page in the [Search Console performance report](https://support.google.com/webmasters/answer/7576553?hl=en). Compare relevant non-brand queries, impressions, clicks and click-through rate by device. Keep changes in search position and query mix in view.
2. In a usability session, start people on the article that matches their task. Record whether they can reach the right step, get to an inspectable outline, and name the independent check they still need. Count sample and own-file paths separately. Someone who correctly chooses a simple manual solution is a useful outcome too.
3. If users open setup but cannot import, inspect file instructions and error recovery first. If a title attracts searches for unrelated work, narrow the promise. Change one thing at a time and compare similar cohorts. Search Console alone cannot measure planner use.

No analytics, advertising scripts or file attribution were added. The comparison inputs stay in page state. The example link loads only the built-in room and consumes its query parameter. It never takes a file URL. English is the crawlable default. The language picker localizes the same documents, with one canonical URL per page.

## Maintenance

Run `npm test -- reading.test publicPages.test` and `npm run build`. With a local production preview running, point `RETWIN_URL` at it and run `npm run test:reading` with Playwright installed or `PLAYWRIGHT_MODULE` set. The browser checks use a temporary profile and produce screenshots and a printable guide. When the headlines or artwork change, run `node training/reading-covers.mjs` against the updated preview, review the images in `public/share` and rebuild.
