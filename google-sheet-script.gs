// Barbell Math: paste this whole file into the Google Sheet's script editor
// (Extensions > Apps Script), then Deploy > New deployment > Web app.
// See README.md for the full steps.

const LOG = 'Log', CFG = 'Config', WTS = 'Weights';
const INITIAL_SETS = 8;

function sheet_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// The app asks for the shared setup (names, weights, workouts, plates).
function doGet() {
  return locked_(readConfig_);
}

function readConfig_() {
  const sh = sheet_(CFG);
  const last = sh.getLastRow();
  const ts = Number(sh.getRange(1, 1).getValue()) || 0;
  let config = '';
  if (last > 1) {
    config = sh.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0]).slice(1)).join('');
  }
  return { ok: true, version: 2, ts, config };
}

function doPost(e) {
  return locked_(() => {
    const d = JSON.parse(e.postData.contents);
    // Older phones can still send logs, but cannot safely replace setup.
    if (d.action === 'log' || d.action === 'logV2') {
      saveLog_(d.rows || []);
      return { ok: true };
    }
    if (d.action !== 'configV2') throw new Error('Update LiftCrew before syncing setup');
    if (!Array.isArray(d.config?.people) || !d.config.people.length) {
      throw new Error('Cannot save an empty crew');
    }
    const current = readConfig_();
    if (d.baseTs !== current.ts) return { ...current, conflict: true };
    const ts = Math.max(Date.now(), current.ts + 1);
    saveConfig_(ts, d.config);
    return { ok: true, ts };
  });
}

// Read the revision and setup together. Flush writes before releasing the lock.
function locked_(run) {
  const lock = LockService.getScriptLock();
  let acquired = false;
  try {
    lock.waitLock(20000);
    acquired = true;
    const result = run();
    SpreadsheetApp.flush();
    return out_(result);
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function saveLog_(rows) {
  const sh = sheet_(LOG);
  const width = rows.reduce((n, r) => Math.max(n, (r.sets || []).length), INITIAL_SETS);
  const columns = sh.getMaxColumns();
  if (8 + width > columns) sh.insertColumnsAfter(columns, 8 + width - columns);
  if (sh.getLastRow() === 0) {
    const head = ['ID', 'Date', 'Workout', 'Name', 'Exercise', 'Weight', 'Unit', 'Total reps'];
    for (let i = 1; i <= width; i++) head.push('Set ' + i);
    sh.appendRow(head);
    sh.setFrozenRows(1);
    sh.hideColumns(1);
  } else {
    const existing = sh.getLastColumn() - 8;
    if (existing < width) {
      const extra = Array.from({length: width - existing}, (_, i) => 'Set ' + (existing + i + 1));
      sh.getRange(1, 9 + existing, 1, extra.length).setValues([extra]);
    }
  }
  // Skip rows already saved, so a retry on bad signal never duplicates.
  const last = sh.getLastRow();
  const seen = {};
  if (last > 1) sh.getRange(2, 1, last - 1, 1).getValues().forEach(r => { seen[r[0]] = true; });
  const add = [];
  rows.forEach(r => {
    if (seen[r.id]) return;
    seen[r.id] = true;
    const sets = r.sets || [];
    const line = [r.id, r.date, r.workout, r.person, r.exercise, r.weight, r.unit, sets.reduce((a, b) => a + b, 0)];
    for (let i = 0; i < width; i++) line.push(i < sets.length ? sets[i] : '');
    add.push(line);
  });
  if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, add[0].length).setValues(add);
}

function saveConfig_(ts, config) {
  // Stored as text chunks for the app to read back. Each chunk starts with "#" so Sheets never treats it as a formula.
  const json = JSON.stringify(config);
  const sh = sheet_(CFG);
  const previous = sh.getLastRow();
  const cells = [[ts]];
  for (let i = 0; i < json.length; i += 40000) cells.push(['#' + json.substr(i, 40000)]);
  while (cells.length < previous) cells.push(['']);
  sh.getRange(1, 1, cells.length, 1).setValues(cells);

  // A readable grid of everyone's working weights. The app overwrites this tab; edit weights in the app.
  const w = sheet_(WTS);
  const ex = config.exercises || [];
  const columns = w.getMaxColumns();
  if (ex.length + 1 > columns) w.insertColumnsAfter(columns, ex.length + 1 - columns);
  w.clear();
  const grid = [['Name (' + config.settings.unit + ')'].concat(ex.map(x => x.name))];
  (config.people || []).forEach(p => {
    const mine = (config.weights || {})[p.id] || {};
    grid.push([p.name].concat(ex.map(x => mine[x.id] || '')));
  });
  w.getRange(1, 1, grid.length, grid[0].length).setValues(grid);
  w.setFrozenRows(1);
}
