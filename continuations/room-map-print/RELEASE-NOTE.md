# Unapplied room-map continuation

Preserved alongside release f7345a4. This branch archives unfinished work; these
patches are not applied to the live application. See README.md for evidence and
remaining tasks.

Three-way merge each patch against its original private baseline and current
main. Never apply the whole snapshot. Preserve main’s completed per-reading tape
roll history, native report metadata and account isolation. The iOS changeTape
hunk is obsolete. Printed room-map rendering and integrated acceptance remain
pending. No private scans, camera imagery or field recordings are included.

The adjacent mobile-flow prototype is a design study with simulated payments and
checks, not a working replacement for the real app. Its build expects Retwin
node_modules, wordmark and Crepe assets under /Users/seb/retwin, plus procedural
gallery renders model.jpg/model20.jpg/model0.jpg. Capture also expects the local
procedural Gallery-tape.glb; the linked Retwin-field-sheet.pdf is not supplied.
