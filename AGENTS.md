# Working together on LiftCrew

LiftCrew (Barbell Math) helps a group share one bar and record sets on iPhones with unreliable signal. A workout must survive a reload and finish offline.

## Coordinate changes

1. Read [CLAUDE.md](CLAUDE.md) for the app design and [README.md](README.md) for user setup. Check the current branch, `git status -sb`, recent commits and relevant open pull requests. Preserve other contributors' edits.
2. Use a short-lived branch from current `main` for new work and open a pull request. `main` is protected: direct pushes are refused, and a pull request needs the `test` check (`node --test tests/sync.test.cjs`, run by `.github/workflows/tests.yml`) to pass before it can merge. For a handoff, continue from the agreed branch and commit. Merging to `main` publishes the site through GitHub Pages.
3. Split work by function when both agents touch `index.html`. Name the functions in the task or PR. For overlapping changes, have one agent implement and the other review the diff. Avoid whole-file formatting.
4. Before handing off, check the full diff against the base and run `git diff --check` on the changes. Include the branch and commit, changed behavior, checks run and results, untested cases, and the next action. Flag any Apps Script deployment separately.

Keep collaboration instructions here, implementation details in `CLAUDE.md` and user steps in `README.md`. Update the relevant guide when behavior changes.

## Preserve these behaviors

- Keep HTML, CSS and plain JavaScript in `index.html` with no build step or remote dependencies. Preserve large tap targets, safe areas, 16px or larger inputs and the dark theme with lime accents.
- The one exception is `athlete-model.js`, which holds the large 3D model data. Keep bulky generated data out of `index.html` so that app updates stay small, and add any new file to `sw.js`.
- Keep existing `barbell-math-v1` data readable. Migrate old records in place. Preserve active sessions, history and queued rows. Use `S` for persistent state and `U` for temporary UI state. Use `save(1)` for shared setup changes and `save()` for local changes.
- Follow the existing `V` views, `data-act` actions in `A` and `data-bind` fields. Escape user text with `esc()` in HTML. Preserve input focus during edits and background sync.
- Keep quarter-unit arithmetic and paired inventory. Build stacks lightest first, display heaviest first and include the return to the first lifter. The exercise's `pl` switch controls plate math. A zero-weight bar can still take plates.
- Check both `cfg()` and `applyCfg()` for shared fields. Keep sessions, history, the queue and sync URL local. Send JSON as a plain string without an explicit JSON content type. Keep row IDs stable on retry and remove only acknowledged rows.
- Check `google-sheet-script.gs` alongside client changes. Log columns expand beyond eight sets as needed. Publishing a changed script requires the sheet owner to update the existing deployment separately.
- Keep asset paths relative for the `/liftcrew/` site. Update `FILES` and bump `CACHE` in `sw.js` when changing the cached asset list. Also bump the cache when old entries must be discarded.

## Test locally

Run `python -m http.server 8765 --bind 127.0.0.1` from the repository root. Open http://127.0.0.1:8765/ in a clean browser profile at 375 x 812. Only `localhost` and `127.0.0.1` skip automatic sheet setup. Verify the sync URL is empty before testing. Use fictional data and mocked responses. Never contact the crew's sheet or include real workout data in commits or review notes.

Run `node --test tests/sync.test.cjs` for mocked sync tests. Choose checks that cover the change.

| Area | Check and expected result |
| --- | --- |
| Loading | With default lb plates and a 45 lb bar, use 135 and 185 lb. Start at 185 with a 45 inside a 25 on each side. Pull the 25s for 135 and add them back for the next round. Also try limited inventory and an unreachable target. |
| Session | Log a 6–10 range with one tap (8), edit it to 11, change a weight and reload offline. Confirm the session resumes. Finish and verify history and pending rows for each lifter and exercise with logged sets. |
| Programs | Switch weeks and check workout filtering and session names. Compare a zero-bar plate exercise with plate math switched off and on. |
| Sync | Mock a failed upload and retry. Check IDs stay stable and rows added during upload remain queued. Test first contact with both an empty and populated setup. |
| Offline | Load online, allow the worker to cache assets, then reload offline. After edits, allow the background refresh to finish and reload again. Report real iPhone testing separately from browser emulation. |
