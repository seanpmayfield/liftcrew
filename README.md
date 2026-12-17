# Barbell Math

A phone app (a web page you add to the iPhone home screen) for planning barbell loads when several people share a bar.

- Lifters are ordered heaviest first.
- Plates are loaded so the lighter lifter's plates sit on the inside. Between lifters you only pull or add the outer plates.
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
5. The hosted app connects automatically. For a custom deployment, unlock trainer mode and paste the link in **Settings > Crew sync > Advanced connection settings**.

The first phone to connect uploads its names, weights and workouts. Every phone that connects after that downloads them, so set up the crew on one phone first.

The sheet gets three tabs:

- **Log**: one row per person per exercise, with weight and reps for each set.
- **Weights**: a readable grid of everyone's working weights. The app rewrites this tab, so change weights in the app, not here.
- **Config**: the app's saved setup. Leave it alone.

Anyone who has the web app link can add rows, so share it only with the crew.

## Updating an existing sheet

Update the script to enable all sync features. In **Extensions > Apps Script**, replace the script with the current `google-sheet-script.gs` and save. Go to **Deploy > Manage deployments**, edit the existing web app, choose **New version** and deploy. Keep the same URL. After the site updates, reopen the app twice online on each phone.

With the original script, rows of up to eight sets still sync. Longer rows and setup changes stay on the phone until the script is updated. Older app versions can send logs but cannot replace shared setup after the script upgrade. The Log tab adds columns for workouts longer than eight sets. Previously omitted sets are not restored automatically.

## When setups differ

When two phones change different working weights, the app combines the edits using the last shared setup. It waits for an active workout to finish before applying the combined weights. If both phones change the same weight differently, other setup details differ, or the phone lacks a saved comparison copy, the app keeps the conflicting copy on the phone. Finish any active workout, compare changes with your crew and choose **Use the crew’s version** to discard local setup edits or **Use this device’s version for everyone** to replace the shared setup. This choice applies to the whole setup. Reapply any edits you want from the other copy. Workout logs sync separately.

An empty crew cannot replace the shared setup. Use the sheet copy to restore a crew removed by mistake.

## Using it at the gym

1. **Today**: pick the workout, tap who is here, Start.
2. The top card shows who is up, the bar, and what to pull or add.
3. Tap a circle to log a set at the target reps. Tap it again to lower the count.
4. Tap any weight to change it. The change is saved for next time.
5. Switch exercises with the chips at the top. **Finish** saves the workout to the Log.

## Suggested weights

Once someone has logged a set on an exercise, the app estimates their one-rep max and suggests their working weight at the start of each workout, based on the planned reps and that week's effort target. You can also type a one-rep max under Crew.

- One tap logs the planned reps, which is the middle of the range. Tap again to enter what you actually did.
- Fall short of the range and the estimate drops and the remaining sets get lighter straight away.
- Reach the top of the range and the estimate rises for the next workout.
- Tap a weight to set it by hand. A hand-set weight is left alone for that workout and becomes the new basis.

Turn **No weight** on (under Workouts) for bodyweight exercises. The app then tracks reps only.

## Trainer planner

Open **Plan** and choose a group at the top. This also selects the group on Today.

- **Calendar** shows the weekly plan. Tap a date to see the exercise order, sets, reps and suggested starting loads for a member. Choose a workout or rest day, then add, remove or reorder exercises for that date. **Restore weekly plan** removes the date override. Today preselects the scheduled workout. A rest day leaves the selection empty.
- **1-rep maxes** shows the whole group for one lift or all weighted exercises for one person. Edit the 1RM column directly. Working weights and maxes belong to the member across groups. Logged sets can update estimates.
- **Setup** manages templates. Choose a recurring weekday per workout or let a leading weekday in the name set it. If several workouts match, the first is the default. Weekly template edits affect every group using that workout. A dated group program uses seven-day weeks from its start date. Without a start date the calendar repeats the stored week.

Under **Crew**, open a member and choose **Exercise model**. The male and female models share the same exercises and weight calculations. Existing members keep the original model until changed.

## Trainer mode and groups

Under **Settings > Trainer**, set a PIN. After that only a phone unlocked with the PIN can change groups, workouts, exercises, plates and the crew list. Everyone can still log workouts and change their own weights. The PIN prevents accidental changes; it is not strong security.

Under **Plan > Setup > Groups**, the trainer can create groups. Each group has its own people, workouts, program weeks and preset weights. The first group starts with everyone and the current plan.

- **Week 1 starts on:** with a date set, each phone shows the right week by itself. The arrows then only change the week you are viewing.
- **% 1RM per week:** loads that share of each lifter's one-rep max. Leave it empty to use the planned reps and the effort note.
- **Preset weights:** the starting weight for anyone in the group with no weight of their own on that exercise.
- **Only in weeks** (on a workout): limits a workout to certain weeks, for example 1-6.

With more than one group, pick yours at the top of the Today screen.

## Exercise animations

In 3D, choose **Hide red** to see the athlete without highlights. **Show red** restores them. The target names stay visible either way. The athlete uses colors sampled from Mindfront’s Aksel material in the [MakeHuman CC0 natural male skin collection](https://static.makehumancommunity.org/assets/assetpacks/skins02.html).

Red highlights show the main muscle groups for the demonstrated movement. Read **Targets** below the model or use **Back** to inspect the posterior view. The colors illustrate anatomy. Actual muscle recruitment varies with technique, equipment and individual anatomy.

During a workout, the demo follows the selected lifter or the person up next. The caption shows the set and achievable weight. Plate colors and order match the workout card, from the inside out on each side. Dumbbell size changes with the weight. Tap a logged set to review its original load. Older sessions may only have a recorded total.

During a workout, tap **Show move** under the exercise chips to see a short animation of the movement. Tap **Expand** for a larger view and **Shrink** to return. Drag the 3D athlete to rotate, select **Front**, **Side** or **Back**, or drag the timeline to inspect any part of a rep. On devices without WebGL a 2D demo appears instead. Use **Pause** to inspect a position or **0.5× speed** to slow down the loop. If Reduce Motion is enabled, tap **Play** to begin. The app picks a demo from the exercise name. The trainer can choose a different one, or none, under **Plan > Setup > Exercises > Animation**. Tap **Play** next to an exercise in Plan to preview it. Demos work offline.

## Notes

- Set an exercise's Bar to 0 for machines and dumbbells. The app tracks weight and reps without plate math.
- Settings > Plates is the number of plates you own in total (both sides). The math will never ask for more than you have.
- When the app is updated online, phones pick up the new version the second time they open it with signal.
- Until a Google Sheet is connected, the log lives only on that phone. Use Log > Export CSV as a backup.


The 3D demos are illustrative and use one set of body proportions. Check the selected variation with your trainer. The 3D athlete is adapted from the [MakeHuman CC0 base mesh, macro targets and weights](https://github.com/makehumancommunity/makehuman/blob/master/LICENSE.md) and embedded in the page. No extra download is needed during a workout.
