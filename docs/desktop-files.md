# Desktop files and offline use

On Home, select **Import session** or drag one Retwin file onto the page. Keep the original scan files separately. For a GLB, glTF, OBJ or ZIP, start a new layout and use the scan picker instead.

| File | Opens as |
| --- | --- |
| `*.plan.retwin.json` | A new field job with a fresh camera setup and check log |
| `*.report.retwin.json` | A read-only field report, even without its original plan |
| `*.retwin.json` | A saved session. Check the replacement prompt if that session already exists locally. |

The file contents determine the type. Home accepts one session up to 32 MiB. Use the picker for older exports with a plain `.json` name. An empty file, unreadable handle, invalid session or changed report produces an error. A training example is a different file format.

With multiple saved sessions, use **Local projects** to return to a layout or reopen a report. The list groups reports separately, even if the most recent item has no local plan. With one session, use the resume action on Home. Local projects belong to the browser profile and site where they were saved.

## Installed desktop app

The manifest requests a new window and a handler for Retwin files. Support depends on the browser and operating system. See [Chrome file handling](https://developer.chrome.com/docs/capabilities/web-apis/file-handling) and [MDN launch options](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/launch_handler).

If Retwin appears in **Open With**, choose it and approve file access if prompted. The handler accepts a single file on Home. It requests only the `.retwin` and `.retwin.json` extensions. If the system recognizes only the final extension, use Import session or rename a copy from `job.plan.retwin.json` to `job.plan.retwin`. Keep the contents unchanged.

## Before going offline

Open the production build online and allow its service worker to finish caching the app. Disconnect, reopen Home and import a test plan. Try a returned report and reopen the original layout from Local projects. Restore the connection if the app fails to reopen. Back up work before clearing site storage. The app shell and browser storage are separate from exported files.

Run `./node_modules/.bin/vitest run src/app/DesktopOpen.test.ts src/lib/transfer.test.ts` for the manifest, simulated launch handles, size guard, parser and project list. Confirm installation, operating-system associations, permission prompts and offline reopening on the intended desktop before relying on them.
