// Barbell Math: paste this whole file into the Google Sheet's script editor
// (Extensions > Apps Script). For an existing web app use Deploy > Manage
// deployments > Edit > New version to keep the connection on every phone.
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

// Simple bound trigger. Paste and fill events may cover many cells and have
// no e.value. Read the grid under the same lock as a phone's config update.
function onEdit(e) {
  if (!e?.range || e.range.getSheet().getName() !== WTS) return;
  locked_(() => {
    const result = readConfig_();
    if (result.weightIssue) e.source.toast(result.weightIssue, 'LiftCrew', 10);
    else if (result.weightEdits) e.source.toast(
      result.weightEdits===1?'Updated one working weight.':'Updated '+result.weightEdits+' working weights.', 'LiftCrew', 4);
    return {ok:true};
  });
}

function storedConfig_() {
  const sh = sheet_(CFG);
  const last = sh.getLastRow();
  const ts = Number(sh.getRange(1, 1).getValue()) || 0;
  let config = '';
  if (last > 1) {
    config = sh.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0]).slice(1)).join('');
  }
  return { ok: true, version: 2, setControls: true, weeks: true, workoutTools: 1, sheetWeights: 1, weekPlan: 1, personalLog: 1, liveView: 1, ts, config };
}

function readConfig_() {
  const result = storedConfig_();
  // A trigger can be delayed or missed. Reconcile again before any read or
  // revision check so a stale phone cannot write over a spreadsheet edit.
  if (result.config) {
    try { importWeights_(result); }
    catch (err) {
      // A problem in Weights must not prevent a finished workout reaching Log.
      result.weightIssue = 'Check Weights and Entries in the spreadsheet, then sync again.';
    }
  }
  return result;
}

function doPost(e) {
  let d;
  try {
    d=JSON.parse(e.postData.contents);
    // A poll only reads one atomic Script Properties value. Writes still take the lock.
    if (d?.action==='sharedBar' && d.op==='read') return out_(sharedBar_(d));
    if (d?.action==='liveViewV1') return out_(watchWorkout_(d));
  } catch (err) { return out_({ok:false,error:String(err)}); }
  return locked_(() => {
    if (d.action === 'historyV1') return historyPage_(d);
    if (d.action === 'sharedBar') return sharedBar_(d);
    if (d.action === 'repairWeeks') return repairWeeks_(d.rows);
    // Older phones can still send logs, but cannot safely replace setup.
    if (d.action === 'log' || d.action === 'logV2') {
      const rows = d.rows || [], positions = rows.length ? saveLog_(rows) : new Map();
      const receipt = {ok:true};
      if (d.entries?.length) {
        saveEntries_(d.entries);
        receipt.entries=true;
      }
      if (!rows.some(r => r.hybrid)) return receipt;
      return { ...receipt, weeks: true, weekNotice: fillWeeks_(rows, positions) };
    }
    if (d.action !== 'configV2') throw new Error('Update LiftCrew before syncing setup');
    if (!Array.isArray(d.config?.people) || !d.config.people.length) {
      throw new Error('Cannot save an empty crew');
    }
    const current = readConfig_();
    const blocked=message=>({ok:false,error:message,weightIssue:message});
    if (current.weightIssue) return blocked(current.weightIssue);
    if (d.baseTs !== current.ts) return { ...current, conflict: true };
    const ts = Math.max(Date.now(), current.ts + 1);
    const old = current.config && JSON.parse(current.config);
    if (old && d.weekPlan!==1 && old.groups?.some(g=>g.program?.weeks?.some(w=>w.moves)))
      throw Error('Reopen the updated app before saving this plan.');
    const previous = old ? weightGrid_(old) : [];
    const sheet = sheet_(WTS);
    if (!previous.length && sheet.getLastRow())
      return blocked('Back up and rename the existing Weights tab before creating a new crew.');
    const issue=writeWeightGrid_(sheet, previous, weightGrid_(d.config));
    if (issue) return blocked(issue);
    saveConfig_(ts, d.config);
    return { ok: true, ts };
  });
}

// Read the revision and setup together. Flush writes before releasing the lock.
function withLock_(run) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const result = run();
    SpreadsheetApp.flush();
    return result;
  } finally { lock.releaseLock(); }
}

function locked_(run) {
  try { return out_(withLock_(run)); }
  catch (err) { return out_({ ok: false, error: String(err) }); }
}

function ensureRows_(sh,required) {
  const count=sh.getMaxRows();
  if (required>count) sh.insertRowsAfter(count,Math.max(100,required-count));
}

// Entries is an audit trail. Log remains one row per run of sets at the same load.
function saveEntries_(entries) {
  const sh=sheet_('Entries');
  if (sh.getLastRow() && sh.getRange(1,1).getValue()!=='Entry ID')
    throw Error('The Entries tab already has other data. Rename that tab to keep it separate.');
  if (!sh.getLastRow()) {
    sh.appendRow(['Entry ID','Entered (UTC)','Phone','Workout date','Workout','Lifter','Exercise','Action','Set','Weight','Unit','Reps','Phone local time']);
    sh.setFrozenRows(1);
    sh.hideColumns(1);
  }
  const end=sh.getLastRow(), seen=new Set(end>1?sh.getRange(2,1,end-1,1).getValues().flat():[]);
  const text=v=>String(v??'').replace(/^([=+@-])/,"'$1");
  const lines=[];
  for (const e of entries) {
    if (!e.id || seen.has(e.id)) continue;
    seen.add(e.id);
    lines.push([e.id,e.at,e.phone,e.date,e.workout,e.person,e.exercise,e.action,e.set,e.weight,e.unit,e.reps,e.local]
      .map(v=>Number.isFinite(v)?v:text(v)));
  }
  ensureRows_(sh,end+lines.length);
  if (lines.length) sh.getRange(end+1,1,lines.length,13).setValues(lines);
}

// A retry can only use an existing, matching Log row. Never append to Log
// or replace a manual entry when an older deployment missed the weekly tabs.
function repairWeeks_(rows) {
  const sh=SpreadsheetApp.getActiveSpreadsheet().getSheetByName(LOG);
  if (!Array.isArray(rows) || !rows.length || !sh || sh.getLastRow()<2)
    throw Error('Check the connected spreadsheet and the saved Log first.');
  const lines=sh.getRange(2,1,sh.getLastRow()-1,sh.getLastColumn()).getValues();
  const positions=new Map(lines.map((line,i)=>[line[0],i+2]));
  for (const row of rows) {
    const line=lines[positions.get(row.id)-2];
    const date=line?.[1];
    const day=typeof date?.getTime==='function'?Utilities.formatDate(date,sh.getParent().getSpreadsheetTimeZone(),'yyyy-MM-dd'):date;
    if (!line || !row.hybrid || day!==row.date || line[2]!==row.workout || line[3]!==row.person ||
        line[4]!==row.exercise || line[5]!==row.weight || line[6]!==row.unit ||
        JSON.stringify(line.slice(8).filter(v=>v!==''))!==JSON.stringify(row.sets))
      throw Error('The saved Log differs from this workout. Check the connection and Log before retrying.');
  }
  return {ok:true,weeks:true,weekNotice:fillWeeks_(rows,positions)};
}

// Keep holes for skipped turns without putting a fake zero in the workout log.
function setSlots_(row) {
  const reps = row.sets || [], slots = row.slots;
  if (!Array.isArray(slots) || slots.length!==reps.length ||
      !slots.every((j,i)=>Number.isInteger(j) && j>=0 && j<500 && (!i || j>slots[i-1]))) return reps;
  const result = [];
  reps.forEach((r,i)=>result[slots[i]]=r);
  return result;
}

function saveLog_(rows) {
  const sh = sheet_(LOG);
  const width = rows.reduce((n, r) => Math.max(n, setSlots_(r).length), INITIAL_SETS);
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
  const seen = new Map();
  if (last > 1) sh.getRange(2, 1, last - 1, 1).getValues().forEach((r,i) => seen.set(r[0],i+2));
  const add = [];
  rows.forEach(r => {
    if (seen.has(r.id)) return;
    seen.set(r.id, last + add.length + 1);
    const sets = r.sets || [];
    const line = [r.id, r.date, r.workout, r.person, r.exercise, r.weight, r.unit, sets.reduce((a, b) => a + b, 0)];
    const cells = setSlots_(r);
    for (let i = 0; i < width; i++) line.push(cells[i]??'');
    add.push(line);
  });
  ensureRows_(sh,last+add.length);
  if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, add[0].length).setValues(add);
  return seen;
}

// Private read codes stay in Script Properties, never in the crew setup,
// log, or public GET. Only the bound spreadsheet menu can issue them.
const historyKey_ = pid => 'liftcrew.history.'+pid;
function showHistoryCodes() {
  const ui=SpreadsheetApp.getUi();
  try {
    const lines=withLock_(()=>{
      const saved=storedConfig_();
      const people=saved.config && JSON.parse(saved.config).people;
      if (!people?.length) throw Error('Sync the crew first.');
      const store=PropertiesService.getScriptProperties();
      return people.map(p=>{
        const key=historyKey_(p.id);
        let code=store.getProperty(key);
        if (!code) {
          code=Utilities.getUuid().replace(/-/g,'').toUpperCase().slice(0,24);
          store.setProperty(key,code);
        }
        const name=String(p.name).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
        return '<label>'+name+'<input readonly onclick="this.select()" value="'+code.match(/.{6}/g).join('-')+'"></label>';
      });
    });
    const html=HtmlService.createHtmlOutput(`<!doctype html><html lang="en"><style>
      body{font:16px/1.4 system-ui,sans-serif;background:#101318;color:#f4f6fa;padding:8px 16px}
      label{display:block;color:#ccf434;font-weight:600;overflow-wrap:anywhere}
      input{display:block;box-sizing:border-box;width:100%;background:#1f222b;color:white;font:16px monospace;
        padding:10px;border:1px solid #545965;border-radius:8px;margin:5px 0 14px;cursor:text}
      </style><p>Click a code to select it. Copy it and share it privately with that lifter only.</p>
      ${lines.join('')}
      <p>On the phone, choose your name under Settings → This phone. Open Log, paste your code and tap Connect history.</p></html>`);
    ui.showModalDialog(html.setWidth(430).setHeight(452),'Personal history codes');
  } catch (err) { ui.alert(err.message); }
}

function resetHistoryCodes() {
  const ui=SpreadsheetApp.getUi();
  if (ui.alert('Reset all history codes?', 'All phones will need new codes to download history. Existing offline copies and Log rows stay in place.',ui.ButtonSet.YES_NO)!==ui.Button.YES) return;
  withLock_(()=>{
    const store=PropertiesService.getScriptProperties();
    for (const k of store.getKeys()) if (k.startsWith(historyKey_(''))) store.deleteProperty(k);
  });
  showHistoryCodes();
}

function hasHistoryCode_(pid,code) {
  return typeof pid==='string' && /^[a-z0-9_]+$/i.test(pid) &&
    typeof code==='string' && !!code && code===PropertiesService.getScriptProperties().getProperty(historyKey_(pid));
}

// A paired participant can watch an explicitly linked workout without
// receiving the host key, an invitation, past performance or write access.
function watchWorkout_({pid,code,baseTs}) {
  if (!hasHistoryCode_(pid,code)) return {ok:false,historyDenied:true,error:'Check your history code.'};
  const room=JSON.parse(PropertiesService.getScriptProperties().getProperty('liftcrew.rotation.v1')||'null');
  const b=room?.board;
  if (!b?.liveView || b.closed || Date.now()>=room.until || b.ts!==baseTs || !b.present.includes(pid))
    return {ok:true,live:null};
  const move=b.moves.find(m=>m.id===b.cur);
  return {ok:true,live:{workout:b.workout,week:b.week,exercise:b.cur,omitted:!!move.omitted,
    rows:b.present.map((id,i)=>({id,sets:move.sets[i].map(([n,w])=>[n,w])}))}};
}

// Read only the selected lifter's completed rows. Log IDs have been
// session-exercise-lifter[-segment] since the first release. A name alone
// cannot identify the owner of a historical row after a rename.
function historyPage_(request) {
  const book=SpreadsheetApp.getActiveSpreadsheet(), {pid,baseTs,after=0}=request;
  if (!hasHistoryCode_(pid,request.code))
    return {ok:false,historyDenied:true,error:'Check the private code for this lifter.'};
  if (!book.getSheetByName(CFG)) throw Error('Sync the crew first.');
  const saved=storedConfig_(), config=saved.config && JSON.parse(saved.config);
  if (baseTs!==saved.ts || config?.people?.filter(p=>p.id===pid).length!==1)
    throw Error('Sync this phone and check its lifter before reading history.');
  const sheet=book.getSheetByName(LOG), total=Math.max(0,(sheet?.getLastRow()||0)-1);
  const end=request.end??total;
  if (!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(end)||end<0||end>total)
    throw Error('Check the Log and sync again.');
  // Pin a high-water mark across pages. A shortened Log needs a fresh read.
  const start=after>end?0:after, next=Math.min(end,start+500);
  const result={ok:true,pid,ts:baseTs,start,next,end,rows:[]};
  if (next===end && request.liveView===1) result.live=watchWorkout_(request).live;
  if (next===start) return result;
  const width=Math.min(sheet.getLastColumn(),508);
  const head=sheet.getRange(1,1,1,width).getValues()[0];
  if (head.slice(0,9).join('|')!=='ID|Date|Workout|Name|Exercise|Weight|Unit|Total reps|Set 1')
    throw Error('Check the Log headings before downloading history.');
  let cols=9;
  while (cols<width && head[cols]==='Set '+(cols-7)) cols++;
  const zone=book.getSpreadsheetTimeZone();
  const lines=sheet.getRange(start+2,1,next-start,cols).getValues();
  for (const line of lines) {
    const [id,when,workout,person,exercise,weight,unit]=line;
    const match=typeof id==='string' && id.match(/^([a-z0-9_]+)-([a-z0-9_]+)-([a-z0-9_]+)(?:-\d+)?$/i);
    if (!match || match[3]!==pid) continue;
    const date=typeof when?.getTime==='function'?Utilities.formatDate(when,zone,'yyyy-MM-dd'):when;
    const sets=[],slots=[];
    for (let j=8;j<cols;j++) {
      if (line[j]==='') continue;
      sets.push(line[j]);slots.push(j-8);
    }
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || ![workout,person,exercise].every(s=>typeof s==='string'&&s.trim()) ||
        !['kg','lb'].includes(unit) || !Number.isFinite(weight) || weight<0 || !sets.length ||
        !sets.every(n=>Number.isSafeInteger(n)&&n>=0)) continue;
    const row={id,date,workout,person,exercise,weight,unit,sets,pid,exerciseId:match[2]};
    if (slots.some((j,i)=>i!==j)) row.slots=slots;
    result.rows.push(row);
  }
  return result;
}

function saveConfig_(ts, config) {
  // Stored as text chunks for the app to read back. Each chunk starts with "#" so Sheets never treats it as a formula.
  const json = JSON.stringify(config);
  const sh = sheet_(CFG);
  const previous = sh.getLastRow();
  const cells = [[ts]];
  for (let i = 0; i < json.length; i += 40000) cells.push(['#' + json.substr(i, 40000)]);
  while (cells.length < previous) cells.push(['']);
  ensureRows_(sh,cells.length);
  sh.getRange(1, 1, cells.length, 1).setValues(cells);
  return json;
}

function weightGrid_(config) {
  const exercises=config.exercises||[];
  return [
    ['Name ('+config.settings.unit+')',...exercises.map(x=>x.name||'')],
    ...config.people.map(p=>[p.name||'',...exercises.map(x=>config.weights?.[p.id]?.[x.id]||'')])
  ];
}

// Keep formatting, notes and unrelated cells. Only write contiguous runs
// that changed, including any old cells vacated by removed members or lifts.
function writeWeightGrid_(sheet,before,after) {
  const rows=Math.max(before.length,after.length), cols=Math.max(before[0]?.length||0,after[0].length);
  ensureRows_(sheet,rows);
  const capacity=sheet.getMaxColumns();
  if (cols>capacity) sheet.insertColumnsAfter(capacity,cols-capacity);
  const literal=v=>typeof v==='string' && v.startsWith('=') ? "'"+v : v;
  if (!before.length) {
    sheet.getRange(1,1,rows,cols).setValues(after.map(row=>row.map(literal)));
    sheet.setFrozenRows(1);
    return;
  }
  const oldRows=before.length, oldCols=before[0].length;
  if ((rows>oldRows && !sheet.getRange(oldRows+1,1,rows-oldRows,after[0].length).isBlank()) ||
      (cols>oldCols && !sheet.getRange(1,oldCols+1,Math.min(oldRows,after.length),cols-oldCols).isBlank()))
    return 'Move the extra cells next to the Weights grid so it can expand, then sync again.';
  for (let r=0;r<rows;r++) {
    const changes=[];
    for (let c=0;c<=cols;c++) {
      const next=after[r]?.[c]??'';
      if (c<cols && (before[r]?.[c]??'')!==next) changes.push(literal(next));
      else if (changes.length) {
        sheet.getRange(r+1,c+1-changes.length,1,changes.length).setValues([changes.slice()]);
        changes.length=0;
      }
    }
  }
}

function importWeights_(result) {
  const config=JSON.parse(result.config), expected=weightGrid_(config);
  const sheet=sheet_(WTS);
  if (!sheet.getLastRow()) return writeWeightGrid_(sheet,[],expected);
  if (sheet.getMaxRows()<expected.length || sheet.getMaxColumns()<expected[0].length) {
    result.weightIssue='Restore the missing rows or columns on Weights, then sync again.';
    return;
  }
  const area=sheet.getRange(1,1,expected.length,expected[0].length);
  const values=area.getValues(), formulas=area.getFormulas(), changes=[];
  const issue=(r,c,message)=>{
    result.weightIssue='Weights!'+sheet.getRange(r+1,c+1).getA1Notation()+' '+message;
  };
  // Validate the whole paste before accepting any part of it. The app owns
  // both axes. Never infer a person's identity from a moved or renamed row.
  let normalize=false;
  for (let r=0;r<expected.length;r++) {
    for (let c=0;c<expected[0].length;c++) {
      const raw=values[r][c], prior=expected[r][c];
      if (formulas[r][c]) return issue(r,c,'contains a formula. Paste values only.');
      if (raw===prior) continue;
      if (!r || !c) return issue(r,c,'has a different heading. Restore the original names and order.');
      if (raw==='') { normalize=true; continue; } // Sparse paste keeps existing weights.
      const p=config.people[r-1], ex=config.exercises[c-1];
      if (!p.name || !ex.name || config.people.some(x=>x!==p&&x.name===p.name) ||
          config.exercises.some(x=>x!==ex&&x.name===ex.name))
        return issue(r,c,'needs unique names. Undo the edit and rename duplicates in LiftCrew.');
      if (ex.nw) return issue(r,c,'is a reps-only exercise. Leave it blank.');
      const weight=typeof raw==='string' && /^(?:\d+\.?\d*|\.\d+)$/.test(raw.trim()) ? Number(raw) : raw;
      if (!Number.isFinite(weight) || weight<0 || weight>10000)
        return issue(r,c,'needs a number from 0 to 10000. Enter 0 to clear a weight.');
      if (raw!==weight || !weight) normalize=true;
      if ((prior||0)!==weight) changes.push({p,ex,r,c,weight});
    }
  }
  if (changes.length) {
    const now=new Date(), at=now.toISOString();
    const local=Utilities.formatDate(now,SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(),'yyyy-MM-dd HH:mm:ss');
    config.weights=config.weights||{};
    const entries=changes.map(({p,ex,r,c,weight})=>{
      config.weights[p.id]={...config.weights[p.id],[ex.id]:weight};
      return {id:['sheet',result.ts,r,c,weight].join('-'),at,local,date:local.slice(0,10),
        phone:'Google Sheets',workout:'Crew',action:'working weight',person:p.name,exercise:ex.name,
        weight,unit:config.settings.unit};
    });
    saveEntries_(entries);
    const ts=Math.max(Date.now(),result.ts+1);
    result.config=saveConfig_(ts,config);
    result.ts=ts;
    result.weightEdits=changes.length;
  }
  if (normalize) writeWeightGrid_(sheet,values,weightGrid_(config));
}

// The week editor is a bound Sheets menu. Only the editor can submit these
// operations. No menu action is routed through the public web app.
const PLAN_DAYS = ['Monday','Tuesday','Wednesday','Friday'];
const planKey_ = value => String(value??'').trim().replace(/\s+/g,' ').toLowerCase();
const weekName_ = week => 'Week '+String(week).padStart(2,'0');
const targetLabel_ = t => t.sets+' x '+t.reps+(t.top>t.reps?'-'+t.top:'');

function weekList_(weeks) {
  const parts=[], label=n=>String(n).padStart(2,'0');
  for (let i=0;i<weeks.length;i++) {
    const start=weeks[i];
    while (weeks[i+1]===weeks[i]+1) i++;
    parts.push(start===weeks[i]?label(start):label(start)+'–'+label(weeks[i]));
  }
  return (weeks.length===1?'Week ':'Weeks ')+parts.join(', ');
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('LiftCrew')
    .addItem('Apply to future weeks…','editFutureWeeks')
    .addItem('Personal history codes…','showHistoryCodes')
    .addItem('Reset history codes…','resetHistoryCodes').addToUi();
}

function editFutureWeeks() {
  const ui=SpreadsheetApp.getUi();
  try {
    const selection=SpreadsheetApp.getActiveSpreadsheet().getActiveRange();
    const tab=selection?.getSheet().getName(), row=selection?.getRow();
    const week=Number(tab?.slice(-2)), day=Math.floor((row-5)/7);
    if (tab!==weekName_(week) || !(week>=1 && week<=12 && PLAN_DAYS[day]))
      throw Error('Select a workout or exercise in Week 01 through Week 12.');
    const data=withLock_(()=>planEditorData_(week,day));
    const html=HtmlService.createHtmlOutput(planDialog_(data)).setWidth(700).setHeight(585);
    ui.showModalDialog(html,'Apply to future weeks');
  } catch (err) { ui.alert(err.message); }
}

function planContext_(week,day) {
  if (!Number.isInteger(week) || week<1 || week>12 || !Number.isInteger(day) || !PLAN_DAYS[day])
    throw Error('Choose a Hybrid PPL week and training day.');
  const live=JSON.parse(PropertiesService.getScriptProperties().getProperty('liftcrew.rotation.v1')||'null');
  if (live && !live.board.closed && live.until>Date.now())
    throw Error('Finish the linked workout before changing the plan.');
  const saved=storedConfig_(), config=saved.config && JSON.parse(saved.config);
  const groups=config?.groups?.filter(g=>g.program?.hybrid && g.program.weeks?.length===12);
  if (groups?.length!==1) throw Error('Sync one 12-week Hybrid PPL group from LiftCrew first.');
  const book=SpreadsheetApp.getActiveSpreadsheet(), log=book.getSheetByName(LOG);
  const logged=new Set();
  if (log && log.getLastRow()>1) {
    for (const [name] of log.getRange(2,3,log.getLastRow()-1,1).getValues()) {
      const match=planKey_(name).match(/^(?:wk|week)\s*(\d+)\s*[·:—–-]?\s*([a-z]+)/);
      if (match && match[2]===PLAN_DAYS[day].toLowerCase()) logged.add(+match[1]);
    }
  }
  return {ts:saved.ts,config,group:groups[0],book,logged,day};
}

// Resolve each slot by its original ID. A replacement keeps its own working
// weights. Changing Tuesday cannot change the same movement on another day.
function planBlock_(ctx,week) {
  const {config,group,book,day,logged}=ctx, name=weekName_(week), label=PLAN_DAYS[day];
  const workouts=config.workouts.filter(w=>group.workouts.includes(w.id) &&
    (w.hybridDay||w.name.split(' ')[0])===label && (!w.weeks?.length||w.weeks.includes(week)));
  const workout=workouts[0], phase=group.program.weeks[week-1];
  if (workouts.length!==1 || workout.ex.length!==6 || new Set(workout.ex).size!==6)
    throw Error('Check the six exercises for '+label+' in '+name+' in LiftCrew.');
  const sheet=book.getSheetByName(name), start=6+day*7;
  if (!sheet || sheet.getMaxRows()<32 || sheet.getMaxColumns()<14)
    throw Error('Check the layout of '+name+'. No plan changes were made.');
  const area=sheet.getRange(start-1,1,7,14);
  const [header,...cells]=area.getValues(), formulas=area.getFormulas().slice(1), notes=area.getNotes().slice(1);
  if (planKey_(header[0]).split(' ')[0]!==label.toLowerCase())
    throw Error('Check the '+label+' heading on '+name+'.');
  const occupied=rows=>rows.some(row=>row.slice(2).some(v=>v!==''));
  const completed=logged.has(week)||occupied(cells)||occupied(formulas)||occupied(notes);
  const moves=workout.ex.map(base=>{
    const edit=phase.moves?.[workout.id]?.[base], id=edit?.id||base;
    const ex=config.exercises.find(e=>e.id===id), target=edit||group.program.hybrid[id];
    if (!ex || !target) throw Error('Check the exercise list for '+label+' in '+name+'.');
    return {base,id,name:ex.name,target:targetLabel_(target)};
  });
  return {workout,phase,sheet,start,cells,formulas,completed,moves};
}

function planEditorData_(week,day) {
  const ctx=planContext_(week,day), source=planBlock_(ctx,week);
  const rows=source.moves.map((m,i)=>{
    // A previously typed exercise or target can be reviewed as a draft.
    const [name,target]=source.cells[i];
    if (!source.completed && source.formulas[i].slice(0,2).some(Boolean))
      throw Error('Keep formulas out of the exercise and target columns.');
    return source.completed ? [m.name,m.target] : [String(name),String(target)];
  });
  return {week,day,ts:ctx.ts,title:weekName_(week)+' · '+source.workout.name,rows,
    basis:JSON.stringify(source.cells.map(r=>r.slice(0,2))),
    completed:source.completed,unit:ctx.config.settings.unit,names:ctx.config.exercises.map(e=>e.name)};
}

function planTarget_(value,row) {
  const m=String(value).trim().match(/^(\d{1,3})\s*[x×]\s*(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?$/i);
  if (!m || !+m[1] || +m[1]>500 || !+m[2] || (m[3] && +m[3]<+m[2]))
    throw Error('Row '+row+' needs sets and reps such as 3 x 8-12 or 2 x 10.');
  return {sets:+m[1],reps:+m[2],top:+(m[3]||m[2])};
}

function planExercise_(config,input,target,row) {
  const name=String(input.name??'').trim().replace(/\s+/g,' ');
  if (!name || name.length>100 || /^[=+@'-]/.test(name) || !/[a-z]/i.test(name))
    throw Error('Enter a plain exercise name in row '+row+'.');
  const matching=config.exercises.filter(e=>planKey_(e.name)===planKey_(name));
  if (matching.length>1) throw Error('Choose a unique name for '+name+' in LiftCrew.');
  if (matching.length) return matching[0];
  if (!['standard','bar','plates','body'].includes(input.equipment))
    throw Error('Choose equipment for the new exercise '+name+'.');
  const ex={id:Utilities.getUuid().replace(/-/g,''),name,...target,
    pl:['bar','plates'].includes(input.equipment),bar:input.equipment==='bar'?(config.settings.unit==='kg'?20:45):0};
  if (input.equipment==='body') ex.nw=true;
  config.exercises.push(ex);
  return ex;
}

function stageWeekEdits_(request) {
  const {week,day,ts,rows,basis}=request;
  const ctx=planContext_(week,day), {config,group}=ctx;
  const changed='The plan or sheet changed. Close this window, sync and reopen the editor.';
  if (ts!==ctx.ts || !Array.isArray(rows) || rows.length!==6) throw Error(changed);
  const source=planBlock_(ctx,week), before=weightGrid_(config), count=config.exercises.length;
  if (JSON.stringify(source.cells.map(r=>r.slice(0,2)))!==basis) throw Error(changed);
  const changes=[];
  source.moves.forEach((old,i)=>{
    const row=source.start+i, target=planTarget_(rows[i].target,row);
    const ex=planExercise_(config,rows[i],target,row);
    if (ex.id!==old.id || targetLabel_(target)!==old.target)
      changes.push({i,old,ex,target,weeks:[]});
  });
  if (!changes.length) throw Error('Change an exercise, set count or rep range first.');
  const patches=[], skipped=[];
  for (let n=week;n<=12 && changes.some(c=>!c.stop);n++) {
    const block=n===week?source:planBlock_(ctx,n);
    const {workout,phase,cells,formulas,moves,sheet,start,completed}=block;
    const lineup=moves.map(m=>m.name), headings=cells.map(row=>row[0]);
    if (completed) skipped.push(n);
    for (const c of changes) {
      if (c.stop) continue;
      const {i,old,ex,target}=c, current=moves[i];
      // Stop just this slot at a scheduled exercise or target transition.
      // Other Friday exercises can continue through the leg press switch.
      if (current.id!==old.id || current.target!==old.target) { c.stop=n; continue; }
      if (completed) continue;
      const row=start+i;
      if (formulas[i][0] || formulas[i][1])
        throw Error('Check the formula in '+weekName_(n)+' row '+row+'.');
      if (n!==week && (planKey_(cells[i][0])!==planKey_(current.name) ||
          targetLabel_(planTarget_(cells[i][1],row))!==current.target)) {
        c.stop=n; continue;
      }
      const area=sheet.getRange(row,1,1,2);
      if (!area.canEdit()) throw Error('Check editing access to '+weekName_(n)+' row '+row+'.');
      lineup[i]=headings[i]=ex.name;
      c.weeks.push(n);
      patches.push({area,previous:cells[i].slice(0,2),next:[ex.name,targetLabel_(target)]});
      const byWorkout=phase.moves||(phase.moves={});
      const slots=byWorkout[workout.id]||(byWorkout[workout.id]={});
      if (!group.program.hybrid[ex.id]) group.program.hybrid[ex.id]={...target};
      if (current.base===ex.id && targetLabel_(group.program.hybrid[ex.id])===targetLabel_(target)) {
        delete slots[current.base];
        if (!Object.keys(slots).length) delete byWorkout[workout.id];
        if (!Object.keys(byWorkout).length) delete phase.moves;
      } else slots[current.base]={id:ex.id,...target};
    }
    if (!completed && [lineup,headings].some(names=>new Set(names.map(planKey_)).size!==names.length))
      throw Error('Each exercise must appear once per workout. Check '+weekName_(n)+'.');
  }
  const lines=changes.map(({old,ex,target,weeks,stop})=>{
    if (!weeks.length) throw Error('No eligible weeks for '+old.name+'. Completed workouts and scheduled changes are protected.');
    return old.name+' ('+old.target+') → '+ex.name+' ('+targetLabel_(target)+')\n'+weekList_(weeks)+
      (stop?' · stops before '+weekName_(stop)+' because the plan changes.':'');
  });
  const added=config.exercises.slice(count);
  for (const ex of added) {
    const equipment=ex.nw?'reps only':!ex.pl?'dumbbells, cable or machine':ex.bar?'barbell, '+ex.bar+' '+config.settings.unit:'plate loaded';
    lines.push('New exercise · '+ex.name+' · '+equipment+(ex.nw?'':'. Set starting loads in Weights before training.'));
  }
  if (skipped.length) lines.push('Kept workouts with saved results or notes · '+weekList_(skipped)+'.');
  if (changes.some(c=>c.target.sets>3)) lines.push('Log keeps all sets. The weekly grid shows the first three.');
  return {config,changes,patches,before,summary:lines.join('\n\n')};
}

function previewWeekEdits(request) {
  return withLock_(()=>stageWeekEdits_(request).summary);
}

function applyWeekEdits(request,preview) {
  return withLock_(()=>{
    const current=readConfig_();
    if (current.weightIssue) throw Error(current.weightIssue);
    const {config,changes,patches,before,summary}=stageWeekEdits_(request);
    if (!preview || preview!==summary) throw Error('The affected weeks changed. Preview again before applying.');
    const after=weightGrid_(config), sheet=sheet_(WTS), written=[];
    const ts=Math.max(Date.now(),current.ts+1);
    let expanded=false;
    try {
      if (after[0].length>before[0].length) {
        const issue=writeWeightGrid_(sheet,before,after);
        if (issue) throw Error(issue);
        expanded=true;
      }
      for (const patch of patches) {
        patch.area.setValues([patch.next]);
        written.push(patch);
      }
      SpreadsheetApp.flush();
      saveConfig_(ts,config);
      SpreadsheetApp.flush();
    } catch (err) {
      // A failed write should not leave a new weekly label pointing at an
      // old setup. Never roll back a revision that actually reached Config.
      if (storedConfig_().ts!==ts) {
        for (const patch of written) patch.area.setValues([patch.previous]);
        if (expanded) writeWeightGrid_(sheet,after,before);
        SpreadsheetApp.flush();
        throw err;
      }
    }
    let message='Plan saved. Tap Settings → Sync now on each phone before training.';
    try {
      const now=new Date(), at=now.toISOString();
      const local=Utilities.formatDate(now,SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(),'yyyy-MM-dd HH:mm:ss');
      saveEntries_(changes.map(({i,old,ex,target,weeks})=>({
        id:'plan-'+ts+'-'+i,phone:'Google Sheets',at,local,date:local.slice(0,10),
        workout:PLAN_DAYS[request.day]+' · weeks '+weeks.join(', '),person:'Group',exercise:ex.name,
        action:'Plan change from '+old.name+' ('+old.target+') to '+targetLabel_(target)
      })));
    } catch (err) { message+=' Check Entries. The audit row could not be saved.'; }
    return message;
  });
}

// Keep the editor in Code.gs so existing owners can update a single file.
function planDialog_(data) {
  const initial=JSON.stringify(data).replace(/</g,'\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
*{box-sizing:border-box}body{margin:0;background:#101318;color:#f4f6fa;font:15px/1.45 system-ui,sans-serif;color-scheme:dark;min-height:100vh;display:flex;flex-direction:column}
main{padding:20px 24px 14px}small{color:#ccf434;font-size:12px;letter-spacing:.1em;font-weight:750}
h2{font-size:22px;margin:4px 0}p{margin:4px 0 14px;color:#bdc5d3}section{display:grid;gap:7px}
.line{display:grid;grid-template-columns:24px minmax(0,1fr) minmax(115px,29%);align-items:center;gap:9px}
.line span{color:#aab4c1;font-size:13px;text-align:center}.line strong{font-size:13px}
input,select,button{font:inherit;border:1px solid #39414b;background:#20252d;color:inherit;border-radius:9px;padding:9px 11px}
input,select{width:100%;font-size:16px}select{grid-column:2/-1;color:#d6f36f}
input:focus,select:focus,button:focus-visible{outline:2px solid #ccf434}
button{font-weight:650;cursor:pointer;min-height:42px}button:disabled{opacity:.5;cursor:wait}
#next{background:#ccf434;color:#101318}footer{position:sticky;bottom:0;padding:12px 24px;background:#161b22;border-top:1px solid #303641}
nav{display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap}
#review{white-space:pre-line;overflow-wrap:anywhere;padding:16px;background:#1b2029;border-radius:12px;border-left:3px solid #ccf434}
footer{margin-top:auto}#status{color:#ffbf9b;overflow-wrap:anywhere}#status:not(:empty){margin-bottom:10px}
[hidden]{display:none!important}@media(max-width:480px){main,footer{padding:12px}.line{gap:5px;grid-template-columns:18px minmax(0,1fr) 110px}input{padding:9px 6px}}
</style></head><body>
<main><small>LIFTCREW &nbsp; / &nbsp; HYBRID PPL</small><h2 id="heading"></h2>
<p id="hint"></p><datalist id="exercises"></datalist>
<section id="form"><div class="line"><span></span><strong>Exercise</strong><strong>Sets × reps</strong></div></section>
<div id="review" hidden></div></main>
<footer><div id="status" role="status"></div><nav><button id="cancel">Cancel</button><button id="next">Preview weeks</button></nav></footer>
<script>
const data=${initial};
const get=id=>document.getElementById(id),form=get('form'),review=get('review'),next=get('next'),cancel=get('cancel');
const key=name=>name.trim().toLowerCase().replace(/\\s+/g,' ');
const existing=new Set(data.names.map(key)), inputs=[];
for(const name of data.names)get('exercises').append(new Option(name,name));
get('heading').textContent=data.title;
const help=(data.completed?'This workout has results. Changes start with the next matching week. ':'')+
  'Choose a lift or type a new one. Use 3 x 8-12 or 2 x 10. Finish and sync all workouts first.';
get('hint').textContent=help;
data.rows.forEach(([name,target],i)=>{
  const row=document.createElement('div');
  row.className='line';
  row.innerHTML='<span></span><input list="exercises" maxlength="100" autocomplete="off"><input maxlength="22"><select hidden><option value="">Select equipment for the new exercise</option><option value="standard">Dumbbells, cable or machine</option><option value="bar">Barbell ('+(data.unit==='kg'?'20 kg':'45 lb')+')</option><option value="plates">Plate loaded, no bar weight</option><option value="body">Bodyweight, reps only</option></select>';
  const [number,lift,range,gear]=row.children;
  number.textContent=i+1;
  for(const [field,label] of [[lift,'Exercise'],[range,'Sets and reps'],[gear,'Equipment']])field.setAttribute('aria-label',label+' '+(i+1));
  lift.value=name;range.value=target;
  lift.oninput=()=>{gear.hidden=!lift.value.trim()||existing.has(key(lift.value))};
  lift.oninput();
  inputs.push({lift,range,gear});form.append(row);
});
let request,summary;
form.oninput=()=>{get('status').textContent=''};
function busy(value,message=''){
  next.disabled=cancel.disabled=value;
  for(const field of form.querySelectorAll('input,select'))field.disabled=value;
  get('status').textContent=message;
}
function edit(){
  summary=null;review.hidden=true;form.hidden=false;
  get('hint').textContent=help;next.textContent='Preview weeks';cancel.textContent='Cancel';busy(false);
}
cancel.onclick=()=>summary?edit():google.script.host.close();
next.onclick=()=>{
  if(next.disabled)return;
  const run=google.script.run.withFailureHandler(error=>{edit();busy(false,error.message)});
  if(!summary){
    const {week,day,ts,basis}=data;
    request={week,day,ts,basis,rows:inputs.map(({lift,range,gear})=>({name:lift.value,target:range.value,equipment:gear.value}))};
    busy(true,'Checking workouts and saved results…');
    run.withSuccessHandler(text=>{
      summary=text;form.hidden=true;review.hidden=false;review.textContent=text;
      get('hint').textContent='Review the changes for everyone. Earlier weeks and saved workouts stay in place.';
      next.textContent='Apply to future weeks';cancel.textContent='Back';busy(false);window.scrollTo(0,0);
    }).previewWeekEdits(request);
  }else{
    busy(true,'Saving the plan…');
    run.withSuccessHandler(text=>{
      summary=null;get('hint').textContent='';review.textContent=text;
      next.hidden=true;cancel.textContent='Done';busy(false);window.scrollTo(0,0);
    }).applyWeekEdits(request,summary);
  }
};
</script></body></html>`;
}

// Only fill the four result cells for a unique lifter, day and exercise in the existing template.
// Dates, formulas and manual results stay intact. Log is the full record, including extra sets.
function fillWeeks_(rows, positions) {
  const norm = x => String(x || '').trim().replace(/\s+/g,' ').toLowerCase();
  const weeks = new Map(), groups = new Map(), warnings = new Set(), seen = new Set();
  for (const r of rows) {
    if (!r.hybrid || seen.has(r.id)) continue;
    seen.add(r.id);
    const {week,day,session} = r.hybrid;
    if (!Number.isInteger(week) || week<1 || week>12 || !['monday','tuesday','wednesday','friday'].includes(norm(day)) ||
        !session || !String(r.id).startsWith(session+'-') || !/^\d{4}-\d\d-\d\d$/.test(r.date) ||
        !Number.isFinite(r.weight) || !r.sets?.length || !r.sets.every(Number.isInteger)) {
      warnings.add('Check the week and training day');
      continue;
    }
    const name = 'Week '+String(week).padStart(2,'0');
    if (!weeks.has(name)) {
      const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
      const area = sh && sh.getMaxColumns()>=14 && sh.getLastRow()>=32 && sh.getRange(1,1,32,14);
      weeks.set(name, area && {sh, grid:area.getValues(), formulas:area.getFormulas(), notes:area.getNotes()});
    }
    const page = weeks.get(name);
    if (!page) { warnings.add('Check the '+name+' template'); continue; }
    const {grid} = page;
    const people = [2,6,10].filter(i => norm(r.person) && norm(grid[2][i])===norm(r.person));
    const blocks = [4,11,18,25].filter(i => norm(grid[i][0]).split(' ')[0]===norm(day));
    const matches = [1,2,3,4,5,6].map(i=>i+blocks[0]).filter(i=>
      norm(r.plannedExercise||r.exercise) && norm(grid[i]?.[0])===norm(r.plannedExercise||r.exercise));
    const col = people[0], row = matches[0];
    if (people.length!==1 || norm(grid[3][0])!=='exercise' ||
        grid[3].slice(col,col+4).map(norm).join()!=='weight,s1,s2,s3' ||
        blocks.length!==1 || matches.length!==1) {
      warnings.add('Check names and exercise headings in '+name);
      continue;
    }
    const key = [name,row,col].join('/');
    const position = positions.get(r.id);
    let entry = groups.get(key);
    if (entry && entry.session!==session &&
        (entry.date>r.date || entry.date===r.date && entry.position>position)) continue;
    if (!entry || entry.session!==session) {
      entry = {name,page,row,col,session,date:r.date,position,segments:[]};
      groups.set(key,entry);
    }
    entry.position = Math.max(entry.position,position);
    entry.segments.push({position,weight:r.weight,sets:r.sets,slots:r.slots,substitute:r.plannedExercise?r.exercise:null});
  }
  for (const {name,page,row,col,date,position,segments} of groups.values()) {
    const present = page.grid[row].slice(col,col+4);
    const note = page.notes[row][col], tag = 'LiftCrew · ';
    let last;
    if (note.startsWith(tag)) {
      try { last=JSON.parse(note.slice(tag.length)); } catch (_) { /* Edited notes are manual. */ }
    }
    if (page.formulas[row].slice(col,col+4).some(Boolean) ||
        (last ? JSON.stringify(last.values)!==JSON.stringify(present) : note || present.some(x=>x!==''))) {
      warnings.add('Kept existing entries in '+name);
      continue;
    }
    if (last && (date<last.date || date===last.date && position<=last.position)) continue;
    segments.sort((a,b)=>a.position-b.position);
    const reps = [];
    for (const part of segments) {
      if (!part.slots) reps.push(...part.sets);
      else setSlots_(part).forEach((r,j)=>reps[j]=r);
    }
    const weight=segments.length===1?segments[0].weight:segments.map(x=>x.weight).join(' / ');
    const values = [segments[0].substitute?'Used '+segments[0].substitute+' · '+weight:weight,
      reps[0]??'',reps[1]??'',reps[2]??''];
    if (reps.length>3) warnings.add('Only the first three sets fit in '+name);
    page.sh.getRange(row+1,col+1,1,4).setValues([values]);
    page.sh.getRange(row+1,col+1).setNote(tag+JSON.stringify({date,position,values}));
  }
  return warnings.size?'Saved to Log. '+[...warnings].join('. ')+'.':'';
}

// One opt-in rotation per deployment. Keep it outside the downloadable crew
// config, under the same script lock. The host alone queues the final workout.
function sharedBar_(d) {
  const store=PropertiesService.getScriptProperties(), key='liftcrew.rotation.v1';
  const saved=JSON.parse(store.getProperty(key)||'null');
  const fail=message=>({ok:false,error:message});
  if (!/^[0-9A-F]{12}$|^[0-9A-F]{32}$/.test(d.key||'') || typeof d.key!=='string')
    return fail('Check the invitation code.');
  const active=saved && Date.now()<saved.until;
  const host=active && saved.host===d.key;
  const seat=active?saved.codes.indexOf(d.key):-1;
  if (d.op==='retire') {
    // A host explicitly switched to one phone offline. Never retire a newer room.
    if (host && !saved.board.closed) {
      saved.board.closed=true;
      saved.board.revision++;
      store.setProperty(key,JSON.stringify(saved));
    }
    return {ok:true,retired:true};
  }
  const validWeight=w=>Number.isFinite(w) && w>=0 && w<=10000;
  function persist(room,entry) {
    let data=JSON.stringify(room);
    // Previous results are optional. Preserve space for actual sets first.
    if (room.previous && Utilities.newBlob(data).getBytes().length>8800) {
      delete room.previous;
      data=JSON.stringify(room);
    }
    if (Utilities.newBlob(data).getBytes().length>8800)
      return fail('The rotation is too large. Continue on the host phone.');
    if (entry && room.board.tools) saveEntries_([entry]);
    store.setProperty(key,data);
    return view(room,true);
  }
  function view(room,updated) {
    const owns=room.host===d.key;
    return {ok:true,updated,board:room.board,seat:owns?-1:seat,...(owns?{codes:room.codes}:{}),
      ...(!owns && d.previous===true && !room.board.closed?{previous:room.previous}:{})};
  }
  if (d.op==='start') {
    if (host) return view(saved,true); // response lost on creation
    if (active && !saved.board.closed) return fail('A shared workout is already open. Join it or finish on the host phone.');
    const cfg=readConfig_(), c=cfg.config && JSON.parse(cfg.config);
    if (cfg.weightIssue) return fail(cfg.weightIssue);
    const g=c && c.groups?.find(x=>x.id===d.group);
    const w=c && c.workouts.find(x=>x.id===d.workout);
    if (!g?.program?.hybrid || !w || !g.workouts.includes(w.id) || d.ts!==cfg.ts)
      return fail('Sync this phone’s Hybrid PPL plan before sharing.');
    const ids=d.present;
    if (d.key.length!==32 || !Array.isArray(ids) || ids.length<2 || new Set(ids).size!==ids.length ||
        !ids.every(pid=>g.people.includes(pid) && c.people.some(p=>p.id===pid)) ||
        !Number.isInteger(d.week) || d.week<1 || d.week>12 || !/^\d{4}-\d\d-\d\d$/.test(d.date) ||
        !Array.isArray(d.ex) || !d.ex.length || new Set(d.ex).size!==d.ex.length || !d.ex.includes(d.cur))
      return fail('Check the group, week and lifters.');
    const edits=g.program.weeks[d.week-1]?.moves?.[w.id];
    if (edits && d.weekPlan!==1) return fail('Reopen the updated app before sharing this workout.');
    const moves=[];
    for (const id of d.ex) {
      const ex=c.exercises.find(x=>x.id===id);
      const target=w.ex.map(key=>edits?.[key]).find(change=>change?.id===id)||g.program.hybrid[id];
      const weights=d.weights?.[moves.length];
      if (!ex || !target || !Number.isInteger(target.sets) || target.sets<1 ||
          !Array.isArray(weights) || weights.length!==ids.length || !weights.every(validWeight))
        return fail('Check the exercise targets and starting weights.');
      moves.push({id,weights,sets:ids.map(()=>[]),limit:target.sets,bar:ex.pl&&!ex.nw?ex.bar:null});
    }
    const board={revision:1,ts:cfg.ts,group:g.id,workout:w.id,week:d.week,date:d.date,
      present:ids,cur:d.cur,moves,closed:false};
    if (edits) board.weekPlan=1;
    if (d.liveView===1) board.liveView=1;
    const codes=ids.map(()=>Utilities.getUuid().replace(/-/g,'').slice(0,12).toUpperCase());
    // Older hosts cannot distinguish skipped turns from completed sets.
    if (d.setControls===true) board.setControls=true;
    if (board.setControls && d.tools===1) board.tools=1;
    const previous=board.setControls && Array.isArray(d.previous)?d.previous:undefined;
    return persist({host:d.key,codes,board,previous,until:Date.now()+12*3600000});
  }
  if (!host && seat<0) return fail('The code is invalid or the workout expired.');
  const board=saved.board;
  if (board.weekPlan && !host && d.op==='read' && d.previous && d.weekPlan!==1)
    return fail('Reopen the updated app before joining this workout.');
  if (board.tools && !host && d.op==='read' && d.previous && !d.tools)
    return fail('Reopen the updated app before joining this workout.');
  if (d.op==='read' || board.closed) return view(saved,false);
  const move=board.moves.find(x=>x.id===board.cur);
  // Day-one weights often arrive at the same time. An older screen may
  // fill a still-blank weight before the first set, never replace another edit.
  const initial=d.op==='weight' && d.initial===true && d.exercise===board.cur &&
    Number.isInteger(d.revision) && d.revision>0 && d.revision<board.revision &&
    move.weights[board.present.indexOf(d.pid)]===0 && !move.sets.some(a=>a.some(entry=>entry[0]!==null));
  if (d.revision!==board.revision && !initial) return view(saved,false);
  if (d.op==='close' && host) {
    board.closed=true;
  } else if (d.op==='select' && host && board.moves.some(x=>x.id===d.exercise)) {
    board.cur=d.exercise;
  } else if (board.tools && host && d.exercise===board.cur && d.op==='omit') {
    move.omitted=!move.omitted;
    if (move.omitted && d.next && board.moves.some(m=>m.id===d.next && !m.omitted)) board.cur=d.next;
  } else if (board.tools && host && d.exercise===board.cur && d.op==='swap') {
    if (move.sets.some(a=>a.some(set=>set[0]!==null)) || board.moves.some(m=>m.id===d.to))
      return fail('Replace only an unlogged exercise with one outside today’s lineup.');
    const current=readConfig_(), config=JSON.parse(current.config);
    const ex=config.exercises.find(e=>e.id===d.to);
    const target=config.groups.find(g=>g.id===board.group)?.program.hybrid?.[d.to]||ex;
    if (current.ts!==board.ts || !ex || !Number.isInteger(target.sets) || target.sets<1 || target.sets>500 ||
        !Array.isArray(d.weights) || d.weights.length!==board.present.length || !d.weights.every(validWeight))
      return fail('Check the replacement and the synced plan.');
    // Preserve the absence of lifters who are done for the day.
    move.sets=move.sets.map(a=>a.length===move.limit?Array.from({length:target.sets},()=>[null,0,0,[]]):[]);
    move.original=move.original||move.id;
    move.id=board.cur=d.to;
    move.weights=d.weights;
    move.limit=target.sets;
    move.bar=ex.pl&&!ex.nw?ex.bar:null;
    delete move.last;
    delete move.omitted;
    if (saved.previous) saved.previous[board.moves.indexOf(move)]=[];
  } else {
    const i=board.present.indexOf(d.pid), j=d.index;
    if (move.omitted || i<0 || !host && i!==seat || move.id!==d.exercise) return fail('Use your own lifter and the current exercise.');
    const sets=move.sets[i];
    if (board.setControls && d.op==='skip') {
      if (!['set','exercise','workout'].includes(d.scope) || j!==sets.length ||
          (j>=move.limit && d.scope!=='workout')) return fail('Check the set to skip.');
      for (const m of d.scope==='workout'?board.moves:[move]) {
        const end=d.scope==='set'?j+1:m.limit;
        if (end>500) return fail('Check the number of sets.');
        while (m.sets[i].length<end) m.sets[i].push([null,0,0,[]]);
      }
    } else if (d.op==='weight' && validWeight(d.weight) && (d.weight || move.bar===null)) {
      move.weights[i]=d.weight;
    } else if (!Number.isInteger(j) || j<0 || j>=move.limit || j>sets.length) {
      return fail('Check the set number.');
    } else if (d.op==='clear' && j<sets.length) {
      const skipped=sets[j][0]===null;
      if (skipped && sets.slice(j).every(x=>x[0]===null)) sets.splice(j);
      else sets.splice(j,1);
      if (!skipped) move.last=null;
    } else if (board.setControls && d.op==='correct' && j<sets.length && sets[j][0]!==null &&
               Number.isInteger(d.reps) && d.reps>=0 && d.reps<=999 && validWeight(d.actual) &&
               (move.bar===null || d.actual>=move.bar)) {
      // A correction changes only this set. The original target stays intact.
      sets[j]=[d.reps,d.actual,sets[j][2],[]];
      move.last=null;
    } else if (d.op==='reps' && Number.isInteger(d.reps) && d.reps>=0 && d.reps<=999) {
      if (j<sets.length && sets[j][0]===null) return fail('Undo the skip first.');
      if (j<sets.length) sets[j][0]=d.reps;
      else {
        // Same order as plan(): heaviest first, reversing ties on plated exercises.
        const order=board.present.map((_,k)=>k).sort((a,b)=>move.weights[b]-move.weights[a] ||
          (move.bar===null?a-b:b-a));
        const min=Math.min(...move.sets.map(s=>s.length));
        if (order.find(k=>move.sets[k].length===min)!==i) return fail('Wait for your turn.');
        if (move.bar!==null && move.weights.some((w,k)=>!w && move.sets[k].length===min))
          return fail('Enter working weights for this round first.');
        if (!Array.isArray(d.stack) || d.stack.length>100 || !d.stack.every(validWeight)) return fail('Check the plates.');
        const actual=move.bar===null?move.weights[i]:move.bar+2*d.stack.reduce((a,b)=>a+b,0);
        if (actual!==d.actual) return fail('Refresh and check the load.');
        sets.push([d.reps,actual,move.weights[i],d.stack]);
        if (board.setControls && move.bar!==null) move.last=d.stack;
      }
    } else return fail('Check the set or weight.');
  }
  board.revision++;
  return persist(saved,d.entry);
}
