# Barbell Math (liftcrew)

Before editing, read [AGENTS.md](AGENTS.md) for the shared Codex and Claude workflow, test cases and handoff checklist.

A phone web app for a small group sharing one barbell. It orders lifters heaviest first, works out which plates go on, and tells the group what to pull or add between lifters. It also logs reps per set and syncs finished workouts to a Google Sheet.

- Live app: https://seanpmayfield.github.io/liftcrew/
- Repository: https://github.com/seanpmayfield/liftcrew (GitHub Pages, `main` branch, root folder)
- Users: a few friends on iPhones, installed through Safari's Add to Home Screen. The gym has weak or no signal, so the app must work fully offline.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | The entire app: markup, CSS and JavaScript in one file. No build step, no dependencies. |
| `athlete-model.js` | The 3D athlete mesh, skin colours and second-body offsets (about 2.2 MB), as `window.ATHLETE_MODEL`. Loaded with `defer` after the app starts and cached by `sw.js` as an optional file. Kept out of `index.html` so that app updates stay small. |
| `sw.js` | Service worker. Serves the cached copy first and refreshes it in the background. |
| `manifest.webmanifest`, `icon-180.png`, `icon-512.png` | Home-screen install metadata and icons. |
| `google-sheet-script.gs` | Google Apps Script the sheet owner pastes into their sheet. Not loaded by the app. |
| `README.md` | Setup steps for end users (hosting, installing, connecting the sheet). |

## Running and testing

Serve the folder over HTTP (the service worker does not run from `file://`):

```
python -m http.server 8765
```

Open http://localhost:8765 at a phone-sized viewport (375 x 812). Run `node --test tests/sync.test.cjs` for the offline sync regression suite. Check changes by seeding data and clicking through a workout.

Because the service worker serves the cached copy first, **a code change shows up on the second load, not the first**. When debugging stale behaviour, check that first.

## Deploying

Commit and push to `main`. GitHub Pages rebuilds in about a minute. Phones pick up the new version the second time they open the app with signal.

Bump `CACHE` in `sw.js` when the list of cached files changes or old cache entries must be thrown away.

## How `index.html` is organised

Plain JavaScript, in this order: constants and state, plate math, views, actions, Google Sheet sync.

- **State `S`**: everything persisted, saved to `localStorage` under `barbell-math-v1`. Holds `settings` (unit, plates, syncUrl), `people`, `exercises`, `workouts`, `weights[personId][exerciseId]`, the active `session`, `history`, and the sync `queue`.
- **State `U`**: transient UI state (selected lifter, open sheets, sync status). Never saved.
- **Rendering**: `render()` rebuilds the current tab from template strings in `V.today`, `V.people`, `V.workouts`, `V.history`, `V.settings`. Always pass user text through `esc()`.
- **Clicks**: one delegated listener dispatches on `data-act` to a function in `A`.
- **Inputs**: fields carry `data-bind="path.into.S"` and save on `change` without re-rendering, so focus is not lost while moving between fields. Add `data-num` (and `data-int`) for numbers.
- `save(1)` marks the shared setup as changed and schedules a sync. `save()` alone is for session and local-only changes.

## Plate math

`slidePlates` compares the previous and current loading diagrams on member switches within an exercise. It shares `sharedPlates` with the planner, respects reduced motion and never changes session state.

Plate calculations are in `plan(list, bar)`. Weights are handled as integers in quarter units (`Q = 4`) to avoid floating-point errors with 2.5 and 1.25 plates.

1. Lifters are processed lightest first. The lightest lifter's plates form the inner stack.
2. Each heavier lifter keeps the lighter lifter's stack and adds plates outside it (nested loading), so stepping down is only pulling outer plates.
3. If the plates on hand cannot do that exactly, it keeps the longest possible inner prefix and re-solves the rest, which produces a swap such as "pull 10 x2, add 2.5".
4. If no exact load exists at all, it uses the closest achievable weight, and the UI shows a "closest to" note.

`solve()` is a bounded search for the fewest plates per side. `inv()` enforces the plate counts from Settings (counts are total plates owned; pairs = count / 2). Each row gets `stack`, `actual`, and `pull` / `add` for the change to the next lifter in the cycle, computed from the common prefix of the two stacks. `moved` is the total plates changed per full rotation, which `tips()` uses to suggest small weight changes that reduce plate swaps.

Each exercise has a `pl` flag (the "Plate math" switch). When it is off (cables, dumbbells, pin-loaded machines) weight and reps are tracked and plate math is skipped. When it is on, `bar` is the empty weight, which can be 0 for a plate-loaded machine.

Rep targets are a range: `reps` is the low end and optional `top` the high end ("3 x 6-10"). One tap logs the rounded midpoint.

## One-rep-max suggestions

`S.orm[personId][exerciseId]` holds an estimated one-rep max, shared like `S.weights`. The engine sits under "one-rep-max suggestions" in `index.html`.

- `suggest(ex, pid, session)` returns `orm x factor`, rounded to a loadable step. `factor` is the week's `pct` if a program week defines one, otherwise Epley from the planned reps (`tapReps`, the middle of the range) plus the week's reps in reserve, times 0.9 on a deload week. `effort()` reads reps in reserve from the week note, including a per-day override such as "Tuesday 3-4 RIR".
- Starting a workout writes each present lifter's suggestion into `S.weights`.
- `learn()` runs on every logged or corrected set. Below the rep range it treats the set as all-out, lowers the estimate and lightens the remaining sets. At or above the top of the range the estimate can only rise and the weight changes next workout. Inside the range nothing changes unless there was no estimate or the weight was set by hand that session (`session.ov`).
- One tap logs the planned reps (middle of the range), not the top. Logging the top by default would raise every estimate each week.
- `session.sw` records the weight used for each set. Finish writes one log row per distinct weight, so row IDs may end in `-2`, `-3`.
- An exercise with `nw` (the "No weight" switch) tracks reps only and is skipped by all of the above.
- `mergeWeights()` merges `orm` item by item exactly as it does `weights`. Any new per-lifter, per-exercise value should be added there, or it will count as a structural change and force the manual choice.

## Sync controls

Log and Settings use syncCard() for pending changes, connection status and manual retry. Keep the sync address inside the collapsed advanced settings. Conflict choices affect the whole crew configuration. Keep both confirmations and the version checks.

## Trainer planner

Plan opens on Calendar. Calendar, 1-rep maxes and Setup are open to all members. The max editor binds to orm directly. Optional people[].model controls the session athlete only. A missing value uses the original model. Female geometry uses signed XYZ offsets sampled from MakeHuman female targets in the same vertex order as the original body, scaled by 135. Hair is attached to the head transform.

Workout weekday is optional (Sunday 0, Saturday 6, unscheduled -1). datedPlan resolves one default workout per day. Group schedule or the ungrouped S.schedule holds optional YYYY-MM-DD entries with rest:true or a workout id and optional ordered ex array. Preserve absent keys for legacy sync comparisons. Calendar previews and session starts share loadPlan and suggest. Changes to an individual date must never modify a workout template or the current session.

## Groups and shared editing

- `S.groups` is an optional list of `{id, name, people, workouts, program, week, start, presets}`. `S.group` (local to the phone, not shared) is the selected group. `grp()`, `gPeople()`, `gWorkouts()`, `gProgram()` and `pweek()` return the active view and fall back to the whole crew and `S.program` when there are no groups. Use them instead of reading `S.people`, `S.workouts` or `S.program` directly on the start screen and when starting a workout.
- The first group created copies everyone, every workout and the current program.
- `wk()` is the week being viewed (`U.week`), else the week by date from the group's `start`, else the stored week. With a start date the arrows only change `U.week`.
- A program week may carry `pct`, the share of each lifter's one-rep max to load; empty means the reps-and-effort formula.
- `preset(exId)` is the group's starting weight for a lifter with no weight of their own; `wOf()` falls back to it and `own()` does not.
- All crew members can edit the plan. Migration drops legacy `pin` and `tr` fields. Sync removes the obsolete PIN from the shared setup using the server revision and preserves concurrent edits.
- `groups` is left out of `cfg()` while empty, so setups saved before this feature still compare equal and weight merging keeps working.

## Exercise animations

The studio renderer samples an embedded RGB triplet per body vertex, excluding the separate eyeballs. Regenerate these colors from the UVs if the vertex order changes. The light pass stores packed depth in a 1024 px framebuffer. Draw the floor, then the athlete and equipment using the same perspective projection. Keep the shoe and grip vertices inside the 16-bit index limit. U.hideMuscles is a local display preference. Check both states after switching exercises and logging a set.

Keep targets keyed to ANIM. The legend, accessible canvas name, SVG highlight paths and 3D renderer use this mapping. anatomy evaluates muscle contours on the bind mesh before skinning. selectMuscles combines the relevant masks only on exercise changes. Leave equipment mask bytes zero. Check front, side and back views through a rep, including the SVG fallback.

sessionDemo uses the highlighted row from rowsFor or the set open in the rep editor. Capture demoLoad before progression changes the weight. The local session.loads[exId][pid][j] snapshot keeps the original stack, colors and unit alongside sw without changing the Sheet format. Pass the same load to both renderers. Check switching lifters, editing past sets, kg rounding and empty bars.

The primary renderer is a single reusable WebGL canvas. `athlete3D.rig(key,t,load)` solves joint positions in decimetres (Y up, Z forward). `motionPlayer` handles rep timing, reduced motion, slow automatic rotation and drag-to-rotate. Keep the mesh embedded for offline use. Its packed little-endian layout is 12 bytes per vertex (3 signed 16-bit coordinates scaled by 2700, 3 bone indices, 2 explicit weight bytes and a palette index), then unsigned 16-bit triangle indices. Keep `ANIM`, `athlete3D.view`, and the rig in sync. Check all views, fixed contacts, joint continuity, and bar paths after movement edits.

The model data is not in `index.html`. `athlete3D.create()` returns `null` until `window.ATHLETE_MODEL` exists, and `motionPlayer.mount()` then leaves the SVG preview in place without creating a canvas, so it can try again. Listen for load on the deferred script itself. Mount the open workout demo or playing Plan preview in place. Never call render() for model readiness because it rebuilds unsaved weight and rep inputs. Do not inline the data again: every app change would make each phone download it again.

Outside a group's program dates (`outsideProgram()` is -1 before the start, 1 after the end), `pweek()` returns `null`, so Today applies no week, phase or deload and shows when the program starts or ended. This matches `datedPlan().outside` on the calendar. Viewing a week with the arrows still works.

Support iOS 14 and later. Avoid `Object.hasOwn`, `Array.prototype.at`, `structuredClone`, `findLast` and `toSorted`; a test checks for them.

The offline fallback SVG renderer lives in `index.html`. `ANIM` defines pose data, props and equipment. `pose(key,t)` returns a frame from 0 to 1 using joint angles and fixed contacts. `animSVG(key)` samples a half-rep and uses SVG transforms to fit the artwork to each moving limb. The lowering phase is longer than the lifting phase. Keep path and transform timing aligned when changing playback speed. Pass `'a'` or `'b'` for a static endpoint. The floor sits at y=104.

The workout demo is always shown and has no controls. `demoCard(ex, load, name, bar)` returns the `.demoStage`, then the bar picture (`.demoBar`, passed in by `vSession` so it sits with the animation instead of inside the lifter's card), the weight line from `loadCaption()` and the target muscles. An exercise with no matching animation keeps its bar picture in the lifter's card. With plate math off, `demoLoad()` still gives a barbell move plates close to its weight (`picturePlates`) for the 3D bar only; `load.bar` stays `null` so the weight line does not present them as an exact stack. It plays whenever `demoPlaying()` is true, which is unless the phone asks for reduced motion, and `motionPlayer` turns the workout view about 8 degrees a second (one turn in 45 seconds) while no finger is down. Plan previews stay static until tapped and do not turn. Do not add playback, speed, angle, expand or muscle toggles back without being asked. Check both endpoints and the midpoint at phone size. Test that fixed contacts stay planted, weights follow hands, and logging a set preserves paused playback.

`animKey(ex)` returns the exercise's `anim` if it names a move, `''` for `'none'`, and otherwise the first `GUESS` pattern that matches the name. Order in `GUESS` matters (for example "incline" before "bench", "hamstring" before "curl"). To add a move, add an `ANIM` entry and a `GUESS` pattern, and extend the name table in the animation test.

## Program weeks

Hybrid PPL is an opt-in group template in Plan → Setup. `installHybrid()` creates a group and five workout templates, preserving the original plan in Everyone if needed. Its group program stores `hybrid[exerciseId]` targets (sets, reps, top and optional inc) and `deloadPct`. `prescribed()` overlays targets without editing the shared exercise. Keep names, equipment, weights and maxes shared. Keep start dates, week filters and one-day overrides on the existing calendar path.

Hybrid sessions snapshot targets, presets, week and training day. `hybridLoad()` powers previews and reduced starting loads. Deload edits go to local `session.reduced`. Never use 1RM suggestions or learning in Hybrid. At confirmed Finish, `earned()` checks all reps, the actual set weights in `sw` and each requested weight in `loads` against the current working weight. Apply earned increases with the same save as the history and queue. The Apps Script must grow the Weights grid to fit every shared exercise.

`S.program.weeks` is an optional list of `{phase, note}`, one per week, and `S.settings.week` is the current week. When a program exists, the start screen shows a week selector, a workout with a `weeks` list only appears in those weeks, and the session name is prefixed with the week ("Wk 3 · Monday · Push"). The start screen preselects the workout whose name begins with today's weekday. The program, the week and the crew travel with the shared setup in the Google Sheet; they are not hard-coded in the app.

## Workout flow

- A session holds the present people, the exercise list, and `sets[exerciseId][personId] = [reps, ...]`.
- "Up now" is the first lifter, in heaviest-first order, with the fewest turns taken. A skipped turn uses `null` in `sets`, `sw` and `loads`. Zero reps is a logged attempt. Keep the three arrays aligned on undo. Skips advance the rotation without changing the last plate stack or earning an increase.
- `rowsFor()` plans the active round without skipped lifters. Keep all rows visible for undo. `vSession()` compares the next stack with `session.lastBar` from the last real lift. A load correction can invalidate the recorded stack, so show the full target when the starting stack is unknown.
- In single-phone mode, tapping the next empty circle logs the target reps. Linked sets open the editor before advancing the turn. Editing a filled circle changes the reps and actual weight of that set. Keep its original requested load for `earned()`.
- Linked weights stay in `session.link.weights` until the host finishes or switches to one phone. Only ordinary working weights carry forward. Deload changes are temporary.
- Finish groups consecutive completed sets at the same load by person and exercise. It adds the workout to `history` and appends rows to `queue` on the host only. A gap before a completed set adds zero-based `slots` to each segment. `setSlots_()` restores the positions in Log and Week tabs. Hold those segments locally until `readConfig_()` advertises `setControls`.
- `lastResult()` matches completed rows by lifter and exercise IDs, falling back to names in older logs. Guest summaries in `S.lastLinked` stay local. A guest who leaves after skipping the rest retains only their own confirmed sets. A guest who sees the rotation close can retain all confirmed sets.

`startingReps()` uses `lastResult()` with the previous program week and matching training day. Preserve zero-based set slots across skips and load changes. Use the recorded Hybrid week and day or recover them from the workout name on a downloaded Log row. Use the normal plan default for missing positions. Keep the regular Last time display chronological, including twice-weekly lifts. The default only supplies an empty circle, one-tap entry or an unsaved linked editor. Keep `factor()`, `earned()`, target ranges and deload calculations independent.

### Additional group

`addGirls()` creates a single empty group on explicit setup. Preserve the original group when the user previously had no groups. The `girls` flag scopes the roster and workout editors. Keep the global exercise catalog and the standard group membership controls.

### Weekly plan changes from Sheets

The container-bound `onOpen` menu launches `editFutureWeeks` for the selected Hybrid day. Keep the dialog in the same script file. The menu submits a six-row draft to `previewWeekEdits`. On confirmation, `applyWeekEdits` runs `stageWeekEdits_` again under the script lock. Check the revision, source cells, shared bar and completed workouts before changing anything. Keep these actions out of `doPost`. Log entries, lifter cells with values or notes, and formulas protect a training day. Each changed slot stops at its own scheduled boundary.

Store changes in `group.program.weeks[n-1].moves[workoutId][baseExerciseId]` as `{id,sets,reps,top}`. Preserve IDs and targets for other weeks and groups. Add new lifts to the catalog with blank weights. `weeklyIds` resolves the lineup and `loadPlan` overlays targets while preserving increments and deload settings. Use them in Today, Calendar, weekly previews, session snapshots and guests. Keep `sharedBar_` set limits in sync. The `weekPlan: 1` flag identifies compatible deployments and app writes. An older client must update before saving a setup with weekly edits or joining an edited rotation.

### Hybrid start date

Use the Monday buttons in `hybridCard()` so mobile date pickers cannot submit a partial date. Browsing months uses only `U.startMonth`. A selected Monday or an empty string for manual weeks is stored in the group's existing `start` field. Use date-only UTC arithmetic when listing Mondays and previewing Week 2.

### Personal phones

`S.phoneLifter` is an optional local person ID. Change it between sessions with `save()`. Leave it out of `cfg()` and preserve it when applying a remote setup. If the ID disappears, keep other members read-only until the user confirms another choice. Use `canEditField()` for profile, weight and max controls and `barCan()` for session input, including the host. Verify the invitation seat before `boardSession()` changes the selected group. The local choice prevents accidental edits and provides no server authentication.

With a personal phone, a multi-lifter Hybrid session waits for linking or a confirmed **One phone** choice. The latter sets `session.onePhone` for workout entry only. Clear it with the session on Finish. Always preserve the host’s ability to select exercises, collect confirmed loads, apply earned increases and queue the full crew’s log. Other sessions default to the selected person only.

### Linked Hybrid workouts

The optional `sharedBar` action uses a single active rotation per script project. `sharedBar_()` checks the current setup revision at creation. It stores the board, a random host key and individual codes in Script Properties behind the script lock. Each stored set holds reps, actual weight, requested weight and the ordered stack. Keep the serialized value under the Apps Script property limit. Access expires after 12 hours. The next rotation replaces the old one. Only the host receives the invitation list. Keep codes, sessions and pending cleanup out of `cfg()`.

Enable `skip` and `correct` only when the host and deployment both support `board.setControls`. The wire format for a skip is `[null,0,0,[]]`. Check revision, seat, exercise and slot before any mutation. The host can include a previous result for each participating lifter and exercise. Return these summaries to invited guests on join only. Drop summaries first if the property would exceed 8,800 bytes.

`barRequest()` polls while the workout is visible and the user is not editing. Writes require the current revision, except for entering an untouched starting weight before anyone logs a set. Verify turn order on the server, including reversed ties on plated exercises. The host controls exercise selection and closes the rotation before using the normal Finish path. A stale Finish refreshes the board for review. Explicit offline fallback retains the host's last confirmed snapshot and retries `retire` with the old host key during sync. A late retirement must never close a different workout.

When a current host taps Link phones, the board advertises `liveView`. A paired participant can see the current exercise and confirmed sets via the last page of `historyV1`, then `liveViewV1`. Verify the personal code, matching setup revision, open rotation, expiry and participant ID. Return only the current exercise, workout, week and each lifter’s confirmed reps and weights. Keep the preview in `U.watch`. A history code cannot write to the board or retrieve invitation codes. Guests who join with their own workout invitation use the existing revision-checked rotation.

`A.sync()` refreshes an active linked rotation as well as crew sync. `pollBar()` updates Today, Log and Settings and skips editing, hidden pages and overlapping reads. On closure, discard the preview and refresh personal history. A one-phone session stays local until Finish.

### Workout controls and diagnostics

`manageExercise()` limits group changes to the host or single phone. `omitExercise()` marks an exercise skipped without erasing sets. `replaceExercise()` swaps an unlogged move for today and records its original ID. `acceptBoard()` rebuilds the linked lineup, including replacement targets. The workbook matches `plannedExercise` to the original row and labels the actual movement. Hold replacement rows on the phone until the script supports them.

`openBar()` awaits an in-flight sync before linking. The current host and script negotiate `board.tools`. Visible linked sessions poll every two seconds, skip overlapping requests and back off after failure. A read uses one atomic Script Properties snapshot. Keep all writes under the script lock. `editing()` protects inputs, report drafts and selection dialogs.

`workoutEntry()` records phone-local and ISO time at entry with a stable per-install code. Keep the code outside the shared config. A single phone stages workout actions in `session.entries` until Finish. The local `entryQueue` also carries direct weight edits and accepted edits from older rotations. Remove only acknowledged IDs and deduplicate on retry. Current linked rotations write Entries on accepted mutations. The host alone writes the workout Log.

`screenDetails()` builds a small, visible diagnostic summary. Never serialize the DOM, setup, roster, sync URL, codes or raw error messages into a report. `reportTo` stays in local storage. The mail client handles sending after the user reviews the draft.

## Google Sheet sync

The app talks to an Apps Script web app whose URL the user pastes into Settings. There is no login on the phones.

- `POST {action:'logV2', rows}` appends rows to the `Log` tab. Row IDs make this idempotent. The optional `hybrid: {week, day, session}` field directs `fillWeeks_()` to an existing weekly page. Match name, day and exercise. Use the date and Log position to ignore delayed replays. The Weight cell note stores the last app-written values so a later workout can preserve manual edits. Surface `weekNotice` separately from the Log receipt.
- `POST {action:'configV2', baseTs, config}`: stores the shared setup in the `Config` tab and rewrites the readable `Weights` tab.
- `GET`: returns `{ok, version: 2, ts, config}`.

### Personal workout history

`personalLog: 1` advertises `POST {action:'historyV1', pid, code, baseTs, after, end}`. The bound spreadsheet menu creates per-lifter codes in Script Properties. Keep them out of GET, URLs, setup, entries, diagnostics and linked workouts. Spreadsheet editors can view or reset all codes. These codes allow personal Log reads and watching a linked session that includes that lifter. Public setup and upload behavior are unchanged.

`historyPage_` checks the code, roster and revision under the script lock. It reads at most 500 data rows from Log per request. The stable `session-exercise-lifter[-segment]` ID selects the lifter even after a rename. Never use a name to authorize reads. The first response fixes the end of the scan. Move the cursor past every row scanned, including pages with no matches. Keep the sheet time zone, zero reps and skipped set positions.

`refreshHistory()` runs after crew sync, including unchanged idle polls because Log appends do not advance the setup revision. A manual sync starts from zero. Publish the downloaded cache to `S.personalLog` only after all pages succeed for the same phone, connection and revision. Discard it on a lifter or address change. On storage pressure, prioritize local workouts over downloaded rows.

`historyFor()` filters the local records, merges sheet results by row ID, groups segments by session and drives Log, sharing, CSV and Last time. Keep the original `S.history`, queue, progression and weekly repair independent. `openBar()` excludes personal downloads from the host’s previous-set summaries.

### Spreadsheet weight sync

`sheetWeights: 1` enables two-way edits in the existing Weights matrix. The bound `onEdit` simple trigger and `readConfig_` use the same script lock. A read reconciles missed paste events before every config revision check. Validate the header, lifter names, numeric values and formulas together against the existing config before accepting a change. Blank means keep, 0 clears the personal weight. Only update the matching ID pairs. One batch advances the setup revision once. Record each changed cell in Entries with source Google Sheets and spreadsheet-local processing time. Preserve the app's existing merge and conflict behavior.

Use `writeWeightGrid_` to update changed cells while keeping formatting and unrelated cells. Leave invalid edits for the user to correct and return `weightIssue` with a cell reference where possible. Continue accepting independent workout rows. The phone's `syncTick` checks a visible idle page every minute, skips active edits, conflicts and sessions, and avoids re-rendering unchanged setup. Opening, foregrounding and manual sync still work with earlier deployments.

`readConfig_()` also advertises `workoutTools: 1`. Use that signal to enable entry uploads and `repairWeeks`. The latter verifies the workout against existing Log rows before reusing `fillWeeks_()`. A sticky notice from a past upload and the currently connected script version are independent.

For an empty destination, `retryWeek` recognizes the deployed v8 script’s specific empty-Log error for a nonempty request. A missing or different row in a populated Log must never offer a copy. Bind the temporary offer to the original history item, URL and setup revision. After separate confirmation, recheck the crew and Log before sending just that workout via `logV2`. Preserve original IDs and slots. Do not queue a replay, run Finish, regenerate entries or advance weights.

`weightReview()` offers per-weight decisions only when a baseline exists and shared structures match. Require a current revision and unchanged device snapshot. Retain the explicit whole-setup choice if a merge cannot be made safely.

Rules worth keeping:

- POST bodies are sent without a Content-Type header, so they go as `text/plain`. That keeps them "simple" requests with no CORS preflight, which Apps Script cannot answer. Do not add a JSON content type.
- The sheet assigns increasing revisions in `ts`. Under one script lock, check the phone's `baseTs` against the stored revision before saving. Reject empty crews and unversioned config writes. Expand Log columns for all sets in a batch.
- A legacy script accepts `log` for rows up to eight sets. Retain longer rows and setup edits until the deployment supports version 2.
- `S.cfgBase` is a local JSON snapshot at `S.cfgTs`. Compare it with both copies before combining independent weight edits per person and exercise. Preserve manual resolution for missing baselines, structural changes or different edits to one weight. Defer weight merges during a session because Finish uses current weights.
- First contact adopts a populated sheet unless local setup edits need resolution. Keep conflicting edits on the phone until the user explicitly picks a copy. Check the revision again on resolution. Keep syncing log rows while setup conflicts are pending. Wait until the session ends before replacing local setup.
- Sync runs on load, on coming back online, when the app returns to the foreground, a few seconds after a setup change, and every minute while anything is pending.
- `soft()` re-renders after a sync only when no input has focus.
- Changing `google-sheet-script.gs` means the sheet owner must paste it again and publish a new version under Deploy > Manage deployments. The URL stays the same.

## Constraints

- Keep it a single dependency-free page that works offline. No frameworks, CDNs or build tooling.
- Target is iPhone Safari in standalone mode. Keep inputs at 16px or larger (smaller triggers zoom on focus) and respect the safe-area insets.
- Keep the visual style: dark background, lime accent, large tap targets.
- Do not commit real names or weights. Keep user data on the phones, in the owner's Google Sheet and in the linked workout property described above.
- The crew's sheet URL is deliberately built in as `SHEET_URL` in `index.html` (the owner's choice, knowing the repository is public). Phones adopt it once on first open; it is skipped on localhost so local testing never writes to the real sheet. Do not point tests at it.

## Not yet verified

- Google Sheet sync has not been run against a real sheet.
- Installing and running offline on a real iPhone has not been checked.
- Two physical phones editing the same setup concurrently have only been simulated in tests.
