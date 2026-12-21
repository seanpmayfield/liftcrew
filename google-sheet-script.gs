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

function readConfig_() {
  const sh = sheet_(CFG);
  const last = sh.getLastRow();
  const ts = Number(sh.getRange(1, 1).getValue()) || 0;
  let config = '';
  if (last > 1) {
    config = sh.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0]).slice(1)).join('');
  }
  const result = { ok: true, version: 2, setControls: true, weeks: true, workoutTools: 1, sheetWeights: 1, ts, config };
  // A trigger can be delayed or missed. Reconcile again before any read or
  // revision check so a stale phone cannot write over a spreadsheet edit.
  if (config) {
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
  } catch (err) { return out_({ok:false,error:String(err)}); }
  return locked_(() => {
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
    const previous = current.config ? weightGrid_(JSON.parse(current.config)) : [];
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
    const moves=[];
    for (const id of d.ex) {
      const ex=c.exercises.find(x=>x.id===id), target=g.program.hybrid[id];
      const weights=d.weights?.[moves.length];
      if (!ex || !target || !Number.isInteger(target.sets) || target.sets<1 ||
          !Array.isArray(weights) || weights.length!==ids.length || !weights.every(validWeight))
        return fail('Check the exercise targets and starting weights.');
      moves.push({id,weights,sets:ids.map(()=>[]),limit:target.sets,bar:ex.pl&&!ex.nw?ex.bar:null});
    }
    const board={revision:1,ts:cfg.ts,group:g.id,workout:w.id,week:d.week,date:d.date,
      present:ids,cur:d.cur,moves,closed:false};
    const codes=ids.map(()=>Utilities.getUuid().replace(/-/g,'').slice(0,12).toUpperCase());
    // Older hosts cannot distinguish skipped turns from completed sets.
    if (d.setControls===true) board.setControls=true;
    if (board.setControls && d.tools===1) board.tools=1;
    const previous=board.setControls && Array.isArray(d.previous)?d.previous:undefined;
    return persist({host:d.key,codes,board,previous,until:Date.now()+12*3600000});
  }
  if (!host && seat<0) return fail('The code is invalid or the workout expired.');
  const board=saved.board;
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
