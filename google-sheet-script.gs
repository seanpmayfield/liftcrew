// Barbell Math: paste this whole file into the Google Sheet's script editor
// (Extensions > Apps Script), then Deploy > New deployment > Web app.
// See README.md for the full steps.

const LOG = 'Log', CFG = 'Config', WTS = 'Weights';
const MAX_SETS = 8;

function sheet_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// The app asks for the shared setup (names, weights, workouts, plates).
function doGet() {
  const sh = sheet_(CFG);
  const last = sh.getLastRow();
  const ts = Number(sh.getRange(1, 1).getValue()) || 0;
  let config = '';
  if (last > 1) {
    config = sh.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0]).slice(1)).join('');
  }
  return out_({ ok: true, ts: ts, config: config });
}

// The app sends finished sets ("log") or a changed setup ("config").
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.action === 'log') saveLog_(d.rows || []);
    else if (d.action === 'config') saveConfig_(d.ts, d.config);
    else throw new Error('Unknown action');
    return out_({ ok: true });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function saveLog_(rows) {
  const sh = sheet_(LOG);
  if (sh.getLastRow() === 0) {
    const head = ['ID', 'Date', 'Workout', 'Name', 'Exercise', 'Weight', 'Unit', 'Total reps'];
    for (let i = 1; i <= MAX_SETS; i++) head.push('Set ' + i);
    sh.appendRow(head);
    sh.setFrozenRows(1);
    sh.hideColumns(1);
  }
  // Skip rows already saved, so a retry on bad signal never duplicates.
  const last = sh.getLastRow();
  const seen = {};
  if (last > 1) sh.getRange(2, 1, last - 1, 1).getValues().forEach(r => { seen[r[0]] = true; });
  const add = [];
  rows.forEach(r => {
    if (seen[r.id]) return;
    seen[r.id] = true;
    const sets = (r.sets || []).slice(0, MAX_SETS);
    const line = [r.id, r.date, r.workout, r.person, r.exercise, r.weight, r.unit, sets.reduce((a, b) => a + b, 0)];
    for (let i = 0; i < MAX_SETS; i++) line.push(i < sets.length ? sets[i] : '');
    add.push(line);
  });
  if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, add[0].length).setValues(add);
}

function saveConfig_(ts, config) {
  // Stored as text chunks for the app to read back. Each chunk starts with "#" so Sheets never treats it as a formula.
  const json = JSON.stringify(config);
  const sh = sheet_(CFG);
  sh.clear();
  const cells = [[ts]];
  for (let i = 0; i < json.length; i += 40000) cells.push(['#' + json.substr(i, 40000)]);
  sh.getRange(1, 1, cells.length, 1).setValues(cells);

  // A readable grid of everyone's working weights. The app overwrites this tab; edit weights in the app.
  const w = sheet_(WTS);
  w.clear();
  const ex = config.exercises || [];
  const grid = [['Name (' + config.settings.unit + ')'].concat(ex.map(x => x.name))];
  (config.people || []).forEach(p => {
    const mine = (config.weights || {})[p.id] || {};
    grid.push([p.name].concat(ex.map(x => mine[x.id] || '')));
  });
  w.getRange(1, 1, grid.length, grid[0].length).setValues(grid);
  w.setFrozenRows(1);
}
