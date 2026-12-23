# Barbell Math

A phone app (a web page you add to the iPhone home screen) for planning barbell loads when several people share a bar.

- Lifters are ordered heaviest first.
- Plates are loaded so the lighter lifter's plates sit on the inside. Between lifters you only pull or add the outer plates. The loading view shows one side of the bar, with the sleeve end on the right. White outlines mark the plates to remove for the next lifter. When members switch, those plates slide off first and new plates slide on. Turn on Reduce Motion on your phone for instant changes.
- Reps are logged per set and saved on the phone. If a Google Sheet is connected, finished workouts are sent there when there is signal.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The whole app |
| `athlete-model.js` | The 3D athlete used in the exercise demos. Downloaded once and kept for offline use |
| `sw.js`, `manifest.webmanifest`, `icon-*.png` | Make it installable and usable with no signal |
| `google-sheet-script.gs` | Script to paste into the Google Sheet (not uploaded with the app) |

## 1. Put the app online (once)

The app needs to live at an `https://` address so iPhones can install it. Any free static host works. With GitHub Pages:

1. Create a free GitHub account and a new **public** repository, for example `barbell`.
2. Upload `index.html`, `sw.js`, `manifest.webmanifest`, `icon-180.png` and `icon-512.png`.
3. In the repository go to Settings > Pages, choose "Deploy from a branch", branch `main`, folder `/ (root)`, and save.
4. After a minute the app is at `https://YOURNAME.github.io/barbell/`.

## 2. Install on each iPhone (once, with internet)

1. Open the address in **Safari**.
2. Tap Share, then **Add to Home Screen**.
3. Open it once from the home screen while still online. After that it works with no signal.

## 3. Connect the Google Sheet (once)

The crew's sheet link is now built into the app (`SHEET_URL` near the top of the script in `index.html`), so phones connect on first open and the steps below are only needed to set up a different sheet. The first phone that has a crew entered uploads it; phones that connect after that download it.

1. Create a new Google Sheet.
2. Extensions > Apps Script. Delete what is there and paste in all of `google-sheet-script.gs`. Save.
3. Deploy > New deployment > type **Web app**. Set "Execute as" to **Me** and "Who has access" to **Anyone**. Deploy and approve the permission prompt.
4. Copy the web app link (it ends in `/exec`).
5. The hosted app connects automatically. For a custom deployment, paste the link in **Settings > Crew sync > Advanced connection settings**.

The first phone to connect uploads its names, weights and workouts. Every phone that connects after that downloads them, so set up the crew on one phone first.

LiftCrew creates tabs as needed.

- **Log** keeps each lifter’s completed sets. A weight change during an exercise starts another row.
- **Weights** shows everyone's working weights. After you enable two-way sync, you can enter weights here or in Crew.
- **Entries** records individual workout actions and working weight changes.
- **Config**: the app's saved setup. Leave it alone.

Anyone with the web app link can read or change the shared setup and add log rows. A link embedded in a public site is visible to visitors. Keep sensitive information out of that setup. Workout invitation codes only control access to an active rotation.

## Updating an existing sheet

Update the script to enable all sync features. In **Extensions > Apps Script**, replace the script with the current `google-sheet-script.gs` and save. Go to **Deploy > Manage deployments**, edit the existing web app, choose **New version** and deploy. Keep the same URL. After the site updates, reopen the app twice online on each phone.

Do this between workouts. Start a fresh linked workout to use skips and correct the weight of a saved set. With an older deployment you can still change working weights and reps. If a skipped set leaves a gap before another set, the phone holds those results until the updated script can put them in the right columns. Tap **Log → Sync now** after the update.

With the original script, rows of up to eight sets still sync. Longer rows and setup changes stay on the phone until the script is updated. Older app versions can send logs but cannot replace shared setup after the script upgrade. The Log tab adds columns for workouts longer than eight sets. Previously omitted sets are not restored automatically.

## Enter working weights in Google Sheets

1. Update the **existing** Apps Script deployment first. On the phone, tap **Settings → Sync now** and look for **Two-way Weights sync on**. Older scripts can overwrite spreadsheet edits. Keep your current Config and sync address.
2. Between workouts, open **Weights** in the connected workbook. Find the lifter in column A and the exercise in row 1. Type a number where they meet, or paste a block of numbers using **Paste special → Values only**. Use the units in A1 and include the bar for barbell lifts. Keep the names, exercise headings and order unchanged.
3. Leave blanks in a paste to keep existing working weights. Type **0** to clear one person's working weight for an exercise. That cell goes blank and a group preset may apply. Leave reps-only exercises blank. Only the working weights in this tab feed the app.
4. LiftCrew checks on opening, when you return to it, and about once a minute while it is visible and idle. To check immediately, tap **Settings → Sync now**. Verify **Crew → lifter → Working** before starting. Active workouts keep their current loads. Weights you change or earn in the app sync back to this same grid.

If a paste includes a formula, a value outside 0–10000 or an invalid heading, weight sync pauses for the grid. Correct the indicated cell and sync again. Unrelated setup edits wait on the phone and finished workout logs can still upload. A conflicting weight prompts a choice between **Crew** (the spreadsheet) and **This phone**. Check **Entries** for changes marked **Google Sheets** and their processing times in UTC and the spreadsheet's time zone.

## When setups differ

On **Today**, tap **Check sync** before linking. Each phone should show the same web app ending and support for linking, weekly retry and entry tracking. Compare the last six characters of the deployment ID with the web app under **Manage deployments**. Keep the full address private. An older script may accept Log entries without filling the weekly tabs.

If you see **Two versions of your crew data**, review it between workouts. Before entering anything, you can use **Back to Today to review**. If you have already started lifting, finish the session on your chosen phone. Logs sync separately.

- The app combines independent weight edits when the two phones share a setup history. For each disputed weight or max, choose the value you want, then tap **Save selected weights**. A personal phone can keep its own lifter’s changes. You can use a shared phone to review changes for everyone.
- If members, plans or settings differ, or the phone lacks a comparison copy, use **Compare changes**. Check with the crew before choosing a whole setup. **Use the crew’s version** discards local setup edits. **Use this device’s version for everyone** replaces the shared setup. Reapply any edits you need from the other copy.

An empty crew cannot replace the shared setup. Use the sheet copy to restore a crew removed by mistake.

## Choose who uses each phone

1. On each phone, open **Settings → Sync now** and check that your crew has loaded.
2. Under **This phone**, tap your own name and confirm. Check the name on **Today**. Each phone remembers its own choice, even offline. Select **Hybrid PPL** on each phone if needed.
3. When training together, the host selects everyone present on **Today** and taps **Start workout → Link phones**. Each guest uses the invitation for their own name. A phone assigned to another lifter will reject the code.

Everyone can see the bar order and weights. Each personal phone can edit its own lifter’s profile, working weights, maxes and sets. The host still changes exercises and finishes for everyone. For a solo workout, leave only yourself selected. Workouts that cannot link phones use just your name on a personal phone.

If someone forgets their phone, the host can tap **One phone** and confirm to log for everyone until **Finish**. Between sessions, use **Settings → This phone → Change** to switch names or select **Use as shared phone**. Shared phones can manage the crew and log for everyone. Existing installs stay shared until you choose a name.

The name choice helps prevent accidental edits. It provides no account authentication. The plan and plates are still shared, and anyone with access to the sync address can still access the shared setup.

### Get previous workouts on a personal phone

Use this after reinstalling LiftCrew or when one phone records sets for the whole crew. The original phone must finish the workout and sync it to the spreadsheet’s **Log** first.

1. The spreadsheet owner updates the existing Apps Script deployment, reloads the spreadsheet and chooses **LiftCrew → Personal history codes**. Click a code to select it, then copy and send just that code privately to the matching lifter. Anyone with spreadsheet editor access can view these codes.
2. On each phone, check **Settings → Sync now**. Confirm that the ending of the web app address matches the host phone. Under **This phone**, choose your own name.
3. Open **Log**, paste your personal history code and tap **Connect history**. This code is separate from the shorter invitation to a live workout.
4. Check the workout date, weight and reps. **Last time** uses those sets in your next workout. The app checks for more completed workouts while idle, when you reopen it and when you tap **Sync now**. Tap **Sync now** for a full refresh after a correction in Log.

Personal phones show and export just that lifter’s rows. A shared phone shows every workout recorded locally. Downloading results leaves the original workouts and working weights alone. An entry typed only on a weekly tab cannot be restored. Keep the hidden row IDs in Log intact.

LiftCrew keeps the code and downloaded workouts on this phone for offline use. **Disconnect history**, changing the assigned lifter or changing the sync address removes this download. Workouts finished on the phone remain. After reinstalling, enter the same code again. If a code was shared by mistake, **LiftCrew → Reset history codes** replaces all codes. Distribute the new ones individually. A reset cannot erase copies already saved offline.

## Using it at the gym

1. On **Today**, pick the workout, select who is here and tap **Start workout**.
2. The top card shows who is up, the bar, and what to pull or add.
3. Check **Last time** for the most recent weights and reps available for this lifter and exercise. **Today** shows the sets so far.
4. Tap your weight to change it for upcoming sets. The first digit on the number pad replaces the displayed value. Use the step buttons to adjust it instead. On one phone, tap a circle to log the planned reps. On linked phones, enter your reps and tap **Save reps**.
5. To fix a completed set, tap its filled circle, edit the weight or reps and tap **Save set**. Earlier sets keep their own weights.
6. Tap **Skip…** to skip your next set, the rest of that exercise or the rest of the workout. If your current exercise is complete, use **Done early?** to skip your remaining exercises. Tap a dashed circle to undo a skip. A skipped turn leaves a blank in the sheet and prevents an automatic increase for that exercise. You can still record a genuine zero.
7. Switch exercises with the chips at the top. **Finish** saves the workout to the Log.

**Last time** uses results recorded here, your connected personal history and previous results shared by the host. A new phone can recover its own lifter’s past sets through **Log → Connect history**.

### Change today’s exercise

The host or single phone can tap **Skip or replace exercise** below the exercise list. **Skip exercise** keeps completed sets and moves on. Select the skipped exercise to restore it. Individual lifters can still use **Skip** next to their names.

Before entering any sets for the exercise, select another move outside today's lineup and tap **Replace for today**. The replacement uses its own weights and equipment. The original template stays in place for future workouts. **Log** shows the actual exercise. The weekly tab labels the substitution in the planned exercise’s Weight cell.

### Report a bug

Tap **Report a bug** at the bottom of the affected screen. Enter the recipients separated by commas and tap **Save addresses on this phone** once per phone. Describe what happened, check the screen details and tap **Open email draft**. You can attach a screenshot and send it from your email app. Hide private codes and links first. **Copy report** also works when no mail app is configured.

## Suggested weights

Outside Hybrid PPL, once someone has logged a set on an exercise, the app estimates their one-rep max and suggests their working weight at the start of each workout, based on the planned reps and that week's effort target. You can also type a one-rep max under Crew.

- One tap logs the planned reps, which is the middle of the range. Tap again to enter what you actually did.
- Fall short of the range and the estimate drops and the remaining sets get lighter straight away.
- Reach the top of the range and the estimate rises for the next workout.
- Tap a weight to set it by hand. A hand-set weight is left alone for that workout and becomes the new basis.

Turn **No weight** on (under Workouts) for bodyweight exercises. The app then tracks reps only.

## Hybrid PPL

If you use crew sync, [update the existing Apps Script deployment](#updating-an-existing-sheet) first. The Weights tab may need extra columns for the 24 exercises. Reopen the app twice online on every phone before training.

1. On one phone, finish any active workout and select the group whose members and presets you want. Open **Plan → Setup → Install 12-week Hybrid PPL**. This creates a separate group. If you had no groups, your original plan stays under **Everyone**. Your history and pending logs stay on the phone.
2. Under **Week 1 starts**, tap **Choose Monday**. Use the arrows to switch months. Each row shows the Week 1 date on the left and when Week 2 begins on the right. Tap a row to set the date for the crew. To clear a date, tap it and choose **Select weeks manually**. You can then change the week on **Today**. After syncing, select **Hybrid PPL** on the other phones. Each phone remembers its own group.
3. Open a day under **Weekly template** to check the order, targets and current loads. Use **Edit** to adjust sets, reps and the increase for that exercise. These targets belong to this group. Matching names reuse the same equipment settings, working weights and maxes across groups. Check the available plates. You can leave new weights blank until the first workout.

| Day | Training |
| --- | --- |
| Monday | Push |
| Tuesday | Accessories, with 3–4 reps in reserve |
| Wednesday | Pull |
| Friday | Legs, starting with Hack Squat in weeks 1–6 and Leg Press in weeks 7–12 |
| Thursday, Saturday and Sunday | Rest, with the option to train or change a date on Calendar |

Starting in Week 2, each empty circle suggests the reps that lifter completed for the same exercise and set on the same training day last week. For example, 10, 9 and 8 on Monday carry over as 10, 9 and 8 on the following Monday workout, even if you do it on Tuesday. A missing or skipped set uses the middle of the planned range for that position. Week 1 uses the plan. Changing the weight keeps the reps from each set.

On one phone, tap to log the displayed number. Tap again to correct it. On linked phones, review or edit the number and tap **Save reps**. Unconfirmed suggestions never count toward a weight increase.

**Finish** shows each earned increase before you confirm. Reach the top of the range with good form on every set at the same prescribed weight. For 3 × 6–10, 10/10/10 qualifies and 10/10/9 does not. Partial, mixed-weight, bodyweight and approximate loads earn no increase. The default step is 5 lb or 2.5 kg. Set it to 0 to disable increases.

Each lifter progresses independently on the next use of that exercise, including Cable Crunch on Monday and Friday. Hybrid PPL uses working weights and leaves 1-rep max estimates alone. Weeks 6 and 12 reduce loads by 10% by default, adjustable in Setup. Changes made in a deload workout last only for that session. Ordinary working weights resume afterward.

### See sets live

1. Choose only the people training with you. The host taps **Today → Start workout → Link phones** before the first set. A shared host phone can enter sets for everyone. **One phone** keeps sets local until Finish.
2. A selected lifter with personal history connected can open **Log → Sync now** to watch the current exercise and confirmed sets. The live view also appears on **Today** and in **Settings**. Keep the app open for automatic updates.
3. To enter your own sets, tap **Join to log my sets** and enter your 12-character workout invitation. Without personal history, use **Join with a workout code**. Only the host starts a workout. Starting separately creates an independent session.
4. **Sync now** refreshes an already joined workout too. Completed history appears after the host taps **Finish** and uploads the results. Watching requires the updated host app and Apps Script. The invitation works independently of personal history.

### Use one bar with several phones

Update the Apps Script on the intended workout sheet first. Check **Settings → Crew sync → Advanced connection settings** on each phone. The site has a default connection. Installing Hybrid PPL leaves that address unchanged. All participants need the same synced crew and an internet connection for live turns.

1. On the host phone, choose the Hybrid PPL week, workout and people on **Today**. Tap **Start workout → Link phones** before logging any sets. Give each other lifter only their own 12-character code. Tap **Codes** to hide the list.
2. On each other phone, open **Today → Join a shared workout**, enter the code and tap **Join**. One workout can be open per script at a time. Codes expire after 12 hours or when the workout ends.
3. Tap **+ Add weight** beside your name for each new exercise. Enter the total including the bar. For plated lifts, wait for all starting weights. Follow **Up now** and check the plates on each side, including the return to the heaviest lifter. If the exact load is unavailable, check the displayed weight before lifting.
4. Tap your set, enter reps and tap **Save reps**. Allow a few seconds for the next turn to appear. The host chooses the next exercise. A host using a shared phone can log for anyone. If the app reports a change from another phone, review the latest sets before trying again.
5. The host taps **Finish** once for everyone. The host phone keeps the local history and sends results to the spreadsheet. Connected personal phones download their own results after the upload. **Leave** on another phone only disconnects that phone.

Choose a host who can stay until the end. A guest leaving early should choose **Skip rest of workout**, wait for the dashes to appear and then tap **Leave**. The next lifter can continue and the host will save the completed sets. If the host stops lifting, the host phone still needs to switch exercises and finish.

If reception drops, pause until the phones reconnect or have everyone stop entering sets. The host can select **One phone**, check the last confirmed entries against the crew’s recollection and add anything missing. Continue and finish offline on that phone. It will retry the upload when connected. Starting and finishing on one phone also works without linking.

While the linked workout is visible, phones check for changes about every two seconds. The status shows the last successful check. Tap **Refresh** for an immediate check. Updates pause while typing or reviewing a dialog and slow down on a weak connection.

### Apply a change to future weeks

1. Finish and sync workouts on all phones first. Update the existing Apps Script deployment and reload the workbook on a computer. On each phone, reopen LiftCrew online and check **Settings → Sync now** for v8.3 or later and **Weekly plan editing on**. Keep using the same web app address.
2. Select an exercise on the starting tab, such as **Week 02**. Choose **LiftCrew → Apply to future weeks…** in the Google Sheets menu. The editor shows all six exercises for that training day. Edit one or more names or targets. Use a range like `3 x 8-12` or a fixed target like `2 x 10`. A new exercise needs an equipment choice. Existing exercises keep their own weights.
3. Choose **Preview weeks** and review the changes for the whole group. Choose **Back** to make corrections or **Apply to future weeks** to save. Typing directly in columns A or B of an unused workout only changes that sheet until you review and apply the draft. Cancel leaves any direct edits in place.
4. Enter working weights for new lifts in **Weights**, then sync the phones. In **Plan → Setup → Weekly template**, select a week and expand the day. A **Sheets** label identifies targets set in the spreadsheet. Use the same menu to revise them. A specific exercise list on Calendar still takes precedence for that date.

Each change starts with the selected week and stops before a different scheduled exercise or target in that row. For example, changing Hack Squat in Week 02 leaves the Week 07 Leg Press switch in place. Other rows can continue through Week 12. Weeks 6 and 12 keep their deloads. Workouts with results in Log or results, formulas or notes under a lifter are skipped. A linked workout must close first. An offline workout is invisible to Sheets until it syncs.

The menu updates the exercise and target columns, the shared plan and any new Weights headings. It records the changes in **Entries**. The weekly layout shows three sets, and Log keeps every set.

### See results in the workbook

Use the Hybrid PPL Google Sheets template with the existing **Week 01** through **Week 12** tabs. Match each unique name in **Crew** to the headings in C3, G3 and K3. Keep the day headings, six exercise rows per day and Weight/S1/S2/S3 columns in place. Use the LiftCrew menu for exercise changes. Tab order does not matter.

After **Finish**, the weekly page shows the actual load and first three sets under each name. Multiple loads are separated by a slash. The **Log** tab keeps every set, with a separate row for each change of weight. **Weights** shows the next working weights. A later workout for the same week and exercise can refresh cells previously filled by the app. The app leaves formulas and manual changes in place. If the weekly layout or names do not match, check the notice on the host phone’s **Log** screen. Missing weekly tabs are never created automatically.

If you see **Saved to Log** with an Apps Script update message, check the connected deployment before trying again. Update the existing deployment once and reopen the app twice online. On the phone that finished the workout, open **Log → Sync now** and tap **Retry weekly tab** on the affected workout. This checks the saved Log rows first. It leaves the Log and manually edited cells alone. A different workbook or edited log row can prevent a match.

### Move a finished workout to a new spreadsheet

Switching the connection syncs the crew setup and pending rows. Workouts that already synced to the old spreadsheet stay in the phone’s Log. To start a new, empty spreadsheet Log with one saved Hybrid PPL workout, use the phone that finished it.

1. Between workouts, open **Log → Sync now**. Check the web app ending and confirm the crew and working weights are correct.
2. Find the saved workout by date and tap **Retry weekly tab**. Confirm the check. If the spreadsheet has no Log entries, an option appears at the top of Log.
3. Check the date, lifters and web app ending. Tap **Copy workout to Log** and confirm. Verify the **Log** and **Week** tabs in Sheets. This uses the original sets and leaves next time’s working weights alone.

If the copy was unconfirmed, use **Retry weekly tab** again to check the saved rows. If the Log already has different entries or the crew differs, the app stops. Keep your phone history and CSV backup. Do not finish the same workout again.

### Entry history

The **Entries** tab records workout actions and manual weight or max changes with UTC and phone-local time, the lifter and a phone ID. Find that ID under **Settings**. It identifies the app installation, so separate installations on one device may have different IDs. Linked entries arrive as they are accepted. One-phone workout entries upload after Finish. Older workouts cannot supply missing phone IDs or times.

## Trainer planner

Open **Plan** and choose a group at the top. This also selects the group on Today.

- **Calendar** shows the weekly plan. Tap a date to see the exercise order, sets, reps and suggested starting loads for a member. Choose a workout or rest day, then add, remove or reorder exercises for that date. **Restore weekly plan** removes the date override. Today preselects the scheduled workout. A rest day leaves the selection empty.
- **1-rep maxes** shows the whole group for one lift or all weighted exercises for one person. Edit the 1RM column directly. Working weights and maxes belong to the member across groups. Logged sets can update estimates.
- **Setup** manages templates. Choose a recurring weekday per workout or let a leading weekday in the name set it. If several workouts match, the first is the default. Weekly template edits affect every group using that workout. A dated group program uses seven-day weeks from its start date. Without a start date the calendar repeats the stored week.

Under **Crew**, open a member and choose **Exercise model**. The male and female models share the same exercises and weight calculations. Existing members keep the original model until changed.

## Shared editing and groups

Everyone using LiftCrew can edit the plan and plate inventory without a PIN. Use a shared phone to add or remove members. On a personal phone, other lifters’ profiles and one-rep maxes are view only. Edits sync across the crew. Coordinate changes before editing shared workouts.

Under **Plan > Setup > Groups**, the trainer can create groups. Each group has its own people, workouts, program weeks and preset weights. The first group starts with everyone and the current plan.

On one shared phone, tap **Plan → Setup → Add Girls group** once and let the change sync. Girls starts with no members, workouts or program weeks. With Girls selected, add names under **Crew** and use **Add workout** in Setup to create independent routines. Selecting existing members shares their weights. Selecting existing workouts shares their templates.

- **Week 1 starts on:** with a date set, each phone shows the right week by itself. The arrows then only change the week you are viewing.
- **% 1RM per week:** loads that share of each lifter's one-rep max. Leave it empty to use the planned reps and the effort note.
- **Preset weights:** the starting weight for anyone in the group with no weight of their own on that exercise.
- **Only in weeks** (on a workout): limits a workout to certain weeks, for example 1-6.

With more than one group, pick yours at the top of the Today screen.

## Exercise animations

In 3D, the muscles an exercise targets are highlighted in red. The athlete uses colors sampled from Mindfront’s Aksel material in the [MakeHuman CC0 natural male skin collection](https://static.makehumancommunity.org/assets/assetpacks/skins02.html).

Red highlights show the main muscle groups for the demonstrated movement. Read **Targets** below the model or use **Back** to inspect the posterior view. The colors illustrate anatomy. Actual muscle recruitment varies with technique, equipment and individual anatomy.

During a workout, the demo follows the selected lifter or the person up next. The caption shows the set and achievable weight. Plate colors and order match the workout card, from the inside out on each side. Dumbbell size changes with the weight. Tap a logged set to review its original load. Older sessions may only have a recorded total.

During a workout, the animation for the current exercise is always shown under the exercise chips. It loops and turns slowly on its own, and you can drag the 3D athlete to rotate it. There are no playback controls. Directly under it are the bar picture with the plates to load (for exercises with plate math), a line with the lifter, the set and the weight, and the muscles the exercise targets. If the phone has Reduce Motion switched on, it shows a still pose and does not turn.

## Notes

- Set an exercise's Bar to 0 for machines and dumbbells. The app tracks weight and reps without plate math.
- Settings > Plates is the number of plates you own in total (both sides). The math will never ask for more than you have.
- When the app is updated online, phones pick up the new version the second time they open it with signal.
- Until a Google Sheet is connected, the log lives only on that phone. Use Log > Export CSV as a backup.


The 3D demos are illustrative and use one set of body proportions. Check the selected variation with your trainer. The 3D athlete is adapted from the [MakeHuman CC0 base mesh, macro targets and weights](https://github.com/makehumancommunity/makehuman/blob/master/LICENSE.md) and embedded in the page. No extra download is needed during a workout.
