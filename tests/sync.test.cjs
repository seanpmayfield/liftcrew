const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const script = fs.readFileSync('google-sheet-script.gs','utf8');
const app = fs.readFileSync('index.html','utf8').split('<script>')[1].split('</script>')[0];

// In-memory Apps Script services. No network or real spreadsheet.
class Sheet {
  constructor(name){this.name=name}
  getName(){return this.name}
  rows = [];
  notes = {};
  formulas = {};
  columns = 26;
  capacity = 1000;
  getMaxRows(){return this.capacity}
  insertRowsAfter(i,n){assert.equal(i,this.capacity);this.capacity+=n}
  getMaxColumns(){return this.columns}
  insertColumnsAfter(i,n){assert.equal(i,this.columns);this.columns+=n}
  getLastColumn(){return Math.max(0,...this.rows.map(r=>r.length))}
  getLastRow(){return this.rows.length}
  setFrozenRows(){}
  hideColumns(){}
  clear(){this.rows=[]}
  appendRow(row){this.rows.push(Array.from(row))}
  getRange(r,c,h=1,w=1){
    const cell=(i,j)=>this.rows[r-1+i]?.[c-1+j]??'';
    const matrix=map=>Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>map[[r+i,c+j]]??''));
    return {
      getSheet:()=>this,
      getRow:()=>r,
      canEdit:()=>!this.readOnly,
      getA1Notation:()=>{
        let col='';
        for(let i=c;i>0;i=Math.floor((i-1)/26))col=String.fromCharCode(65+(i-1)%26)+col;
        return col+r;
      },
      getNotes:()=>matrix(this.notes),
      isBlank:()=>Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>
        cell(i,j)===''&&!this.formulas[[r+i,c+j]])).flat().every(Boolean),
      getFormulas:()=>matrix(this.formulas),
      setNote:value=>{this.notes[[r,c]]=value},
      getValue:()=>cell(0,0),
      getValues:()=>Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>cell(i,j))),
      setValues:values=>{
        assert.ok(c+w-1<=this.columns);
        assert.equal(values.length,h);
        values.forEach((row,i)=>{
          assert.equal(row.length,w);
          const target=this.rows[r-1+i]??=[];
          row.forEach((v,j)=>target[c-1+j]=v);
        });
      }
    };
  }
}

function backend(lock={waitLock(){},releaseLock(){}}){
  const tabs={};
  const properties=new Map();
  const notices=[],ui={ButtonSet:{YES_NO:'yes_no'},Button:{YES:'yes'},alert:message=>{notices.push(message);return ui.answer},
    createMenu:name=>{const items=[];return {addItem(item,action){items.push({name,item,action});return this},
      addToUi(){ui.items=items;ui.menu=items[0]}}},
    showModalDialog:dialog=>{ui.html=dialog.html}};
  const book={getSheetByName:n=>tabs[n],insertSheet:n=>tabs[n]=new Sheet(n),
    getActiveRange:()=>ui.range,
    getSpreadsheetTimeZone:()=>'UTC',toast:message=>notices.push(message)};
  const ctx=vm.createContext({
    SpreadsheetApp:{getActiveSpreadsheet:()=>book,getUi:()=>ui,flush(){}},
    HtmlService:{createHtmlOutput:html=>({html,setHeight(){return this},setWidth(){return this}})},
    LockService:{getScriptLock:()=>lock},
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>properties.get(k)||null,
      getKeys:()=>[...properties.keys()],deleteProperty:k=>properties.delete(k),
      setProperty:(k,v)=>{assert.ok(Buffer.byteLength(v)<=9000);properties.set(k,v)}})},
    Utilities:{getUuid:()=>require('node:crypto').randomUUID(),newBlob:s=>({getBytes:()=>Buffer.from(s)}),
      formatDate:(d,zone,format)=>d.toISOString().slice(0,format==='yyyy-MM-dd'?10:19).replace('T',' ')},
    ContentService:{MimeType:{},createTextOutput:s=>({setMimeType:()=>JSON.parse(s)})},
    Date:class extends Date {static now(){return 100}}
  });
  vm.runInContext(script,ctx);
  const send=data=>data?ctx.doPost({postData:{contents:JSON.stringify(data)}}):ctx.doGet();
  const edit=range=>ctx.onEdit({range,source:book});
  return {tabs,send,edit,notices,ui,ctx};
}

function phone(send,{confirm,alert,stored}={}){
  const noop=()=>{},modelScript=new EventTarget(),fields={'#app':{},'#rIn':{},'#wIn':{},'#setWeight':{},'#barJoin':{}};
  const ctx=vm.createContext({
    document:{addEventListener(type,fn){if(type==='change')this.change=fn},querySelectorAll:()=>[],querySelector:s=>s==='#athleteModel'?modelScript:fields[s]||{}},
    window:{addEventListener:noop,scrollTo:noop,crypto:require('node:crypto').webcrypto},
    confirm,alert,location:{hostname:'localhost'},File,navigator:{},localStorage:{getItem:()=>stored?.value,setItem:(_,v)=>{if(stored)stored.value=v}},
    requestAnimationFrame:f=>ctx.frame=f,setInterval:(fn,ms)=>{if(ms===60000)ctx.minute=fn},setTimeout:noop,clearTimeout:noop,AbortController,
    fetch:async(url,options)=>{
      assert.match(url,/^mock(?:\/[a-zA-Z0-9]{6}\/exec)?$/);
      const reply=await send(options.body&&JSON.parse(options.body));
      return {json:async()=>reply};
    }
  });
  vm.runInContext(app,ctx);
  return {fields,modelScript,navigator:ctx.navigator,minute:ctx.minute,tick:t=>ctx.frame(t),window:ctx.window,document:ctx.document,...vm.runInContext("S.settings.syncUrl='mock';S.needInit=true;({S,U,A,sync,barRequest,reportURL,pollBar,save,suggest,learn,effort,cfg,applyCfg,grp,gPeople,gWorkouts,wk,wOf,parseWeeks,wkStr,today,ANIM,animKey,animSVG,pose,demoCard,athlete3D,motionPlayer,rowsFor,demoLoad,vSession,targets,targetText,V,vStart,datedPlan,saveDay,conflictCard,outsideProgram,pweek,barSVG,slidePlates,lastResult,historyFor})",ctx)};
}

async function weightCrew(){
  const book=backend(), host=phone(book.send,{confirm:()=>true});
  host.S.people=['a','b','c'].map(id=>({id,name:'Example '+id.toUpperCase()}));
  host.A.hybrid();
  const [x,y]=host.gWorkouts()[0].ex;
  host.S.weights={a:{[x]:100},b:{[x]:115}};
  host.S.orm={a:{[x]:170}};
  await host.sync();
  const grid=book.tabs.Weights, col=host.S.exercises.findIndex(e=>e.id===x)+2;
  return {...book,host,grid,col,x,y};
}

test('Weights bulk paste syncs three lifters and decimals, keeps blanks, records the source once and leaves other data alone',async()=>{
  const {send,tabs,edit,host,grid,col,x,y}=await weightCrew();
  const second=phone(send),third=phone(send);
  await second.sync();await third.sync();third.S.phoneLifter='c';
  const original=send(), before=JSON.parse(original.config);
  assert.equal(original.sheetWeights,1);
  const area=grid.getRange(2,col,3,2);
  area.setValues([[125,52.5],['',60],[85,'72.5']]);
  edit(area);edit(area);
  const updated=send(), after=JSON.parse(updated.config);
  assert.equal(updated.ts,original.ts+1);
  assert.deepEqual(after.weights,{a:{[x]:125,[y]:52.5},b:{[x]:115,[y]:60},c:{[x]:85,[y]:72.5}});
  assert.deepEqual({...after,weights:before.weights},before);
  assert.deepEqual(area.getValues(),[[125,52.5],[115,60],[85,72.5]]);
  assert.equal(tabs.Entries.rows.length,6);
  for(const row of tabs.Entries.rows.slice(1)){
    assert.equal(row[2],'Google Sheets');assert.equal(row[7],'working weight');
    assert.match(row[1],/Z$/);assert.match(row[12],/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  }
  for(const p of [host,second,third]){
    await p.minute();
    assert.deepEqual(JSON.parse(JSON.stringify(p.S.weights)),after.weights);
    assert.equal(p.S.cfgTs,updated.ts);
    assert.match(p.V.settings(),/Two-way Weights sync on/);
  }
  assert.equal(third.S.phoneLifter,'c');
  assert.equal(tabs.Log,undefined);
  assert.equal(send().ts,updated.ts);
});

test('Zero resets one working weight, leaving a preset and one-rep max intact',async()=>{
  const {host,send,tabs,grid,col,x}=await weightCrew();
  host.grp().presets[x]=75;host.save(1);await host.sync();
  grid.getRange(2,col).setValues([[0]]);
  await host.sync();
  assert.equal(host.S.weights.a[x],0);
  assert.equal(host.S.orm.a[x],170);
  assert.equal(host.wOf('a',x),75);
  assert.equal(grid.getRange(2,col).getValue(),'');
  assert.equal(tabs.Entries.rows[1][9],0);
  const ts=send().ts;
  assert.equal(send().ts,ts);
  assert.equal(tabs.Entries.rows.length,2);
});

test('A missed edit event is reconciled before an in-flight phone write, with the revision checked under lock',async()=>{
  const {send,tabs,grid,col,x,y}=await weightCrew();
  let race=true;
  const p=phone(data=>{
    if(race&&data?.action==='configV2'){
      race=false;
      grid.getRange(3,col).setValues([[145]]);
    }
    return send(data);
  });
  await p.sync();
  p.S.weights.a[y]=65;p.save(1);
  await p.sync();
  assert.equal(p.U.conflict,null);
  assert.equal(p.S.cfgDirty,false);
  assert.equal(p.S.weights.b[x],145);
  assert.equal(JSON.parse(send().config).weights.a[y],65);
  assert.deepEqual(grid.getRange(2,col,2,2).getValues(),[[100,65],[145,'']]);
  assert.equal(tabs.Entries.rows.length,2);
});

test('Overlapping phone and Sheets weights wait for a decision and retain unrelated edits',async()=>{
  const {host,grid,col,x,y}=await weightCrew();
  host.S.weights.a[x]=130;host.save(1);
  grid.getRange(2,col,2,2).setValues([[150,42.5],[105,'']]);
  await host.sync();
  assert.match(host.conflictCard(),/Crew · 150/);
  assert.match(host.conflictCard(),/This phone · 130/);
  assert.equal(grid.getRange(2,col).getValue(),150);
  assert.equal(host.S.weights.a[x],130);
  host.fields['#resolve-0']={value:'phone'};
  await host.A.resolveWeights();
  assert.equal(host.S.weights.a[y],42.5);
  assert.equal(host.S.weights.b[x],105);
  assert.equal(grid.getRange(2,col).getValue(),130);
});

test('A bad paste blocks setup writes with a cell address, but finished Log rows still upload',async()=>{
  const {host,grid,send,tabs,edit,notices,col,x,y}=await weightCrew();
  const range=grid.getRange(2,col,1,2), address=grid.getRange(2,col+1).getA1Notation();
  const original=send();
  for(const bad of [-5,10001,true,'100 lb',new Date(),Infinity]){
    range.setValues([[125,bad]]);edit(range);
    assert.ok(notices.at(-1).includes(address));
    assert.equal(send().ts,original.ts);
    assert.equal(send().config,original.config);
  }
  assert.equal(tabs.Entries,undefined);
  grid.formulas[[2,col+1]]='=100+5';
  range.setValues([[125,105]]);
  host.S.weights.b[y]=70;host.save(1);
  host.S.queue.push({id:'completed',sets:[8]});
  await host.sync();
  assert.ok(host.U.sync.includes(address));assert.match(host.U.sync,/formula/);
  assert.equal(host.S.queue.length,0);
  assert.equal(tabs.Log.rows.length,2);
  assert.equal(host.S.cfgDirty,true);
  assert.equal(send({action:'configV2',config:host.cfg(),baseTs:original.ts}).ok,false);
  assert.equal(send().config,original.config);
  assert.equal(range.getValue(),125);
  delete grid.formulas[[2,col+1]];
  await host.sync();
  assert.equal(host.S.weights.a[x],125);assert.equal(host.S.weights.b[y],70);
  assert.equal(host.S.cfgDirty,false);
});

test('Weights edits wait during an active workout, reach the next session and never rewrite the logged load',async()=>{
  const {host,grid,tabs,col,x}=await weightCrew();
  beginHybrid(host);logReps(host,'a',[8]);
  grid.getRange(2,col).setValues([[135]]);
  await host.minute();
  assert.equal(tabs.Entries,undefined);
  await host.sync();
  assert.match(host.U.sync,/until the workout ends/);
  assert.equal(host.S.weights.a[x],100);
  await host.A.finish();
  assert.equal(tabs.Log.rows[1][5],100);
  assert.equal(host.S.weights.a[x],135);
  const s=beginHybrid(host);
  assert.equal(host.rowsFor(host.S.exercises.find(e=>e.id===s.cur)).rows.find(r=>r.pid==='a').w,135);
});

test('Changed headings, moved names and duplicate exercises never send the weight to another lifter or lift',async()=>{
  const {host,grid,send,col,x,y}=await weightCrew();
  const before=send(), head=grid.getRange(1,col).getValue();
  grid.getRange(2,col).setValues([[160]]);
  grid.getRange(1,col).setValues([['Different']]);
  assert.match(send().weightIssue,/heading/);
  grid.getRange(1,col).setValues([[head]]);
  grid.getRange(2,1).setValues([['Example B']]);
  assert.match(send().weightIssue,/Weights!A2/);
  assert.equal(send().config,before.config);
  grid.getRange(2,1).setValues([['Example A']]);
  await host.sync();
  assert.equal(host.S.weights.a[x],160);
  host.S.exercises.find(e=>e.id===y).name=head;host.save(1);await host.sync();
  grid.getRange(2,col).setValues([[170]]);
  assert.match(send().weightIssue,/unique names/);
  assert.equal(JSON.parse(send().config).weights.a[x],160);
});

test('Only the managed Weights grid changes, and growth stops before overwriting other cells',async()=>{
  const {host,grid,send,edit,tabs,col,x}=await weightCrew();
  const before=send();
  grid.getRange(2,col).setValues([[95]]);
  edit(tabs.Config.getRange(1,1));
  assert.equal(tabs.Entries,undefined);
  grid.insertColumnsAfter(grid.getMaxColumns(),1);
  const outside=grid.getRange(1,grid.getLastColumn()+1);
  outside.setValues([['Notes']]);
  grid.notes[[2,col]]='Personal note';
  await host.sync();
  assert.equal(host.S.weights.a[x],95);
  assert.equal(send().ts,before.ts+1);
  host.S.exercises.push({id:'extra',name:'Practice'});host.save(1);
  await host.sync();
  assert.match(host.U.sync,/extra cells/);
  assert.equal(outside.getValue(),'Notes');assert.ok(host.S.cfgDirty);
  outside.setValues([['']]);await host.sync();
  assert.equal(outside.getValue(),'Practice');
  host.S.weights.a[x]=120;host.save(1);await host.sync();
  assert.equal(grid.getRange(2,col).getValue(),120);
  assert.equal(grid.notes[[2,col]],'Personal note');
  delete tabs.Weights;
  assert.equal(send().weightIssue,undefined);
  assert.equal(tabs.Weights.getRange(2,col).getValue(),120);
});

test('An idle refresh waits for a visible non-editing phone and skips older deployments',async()=>{
  const {host,send,grid,col,x}=await weightCrew();
  grid.getRange(2,col).setValues([[130]]);
  host.document.hidden=true;await host.minute();assert.equal(host.S.weights.a[x],100);
  host.document.hidden=false;host.document.activeElement={tagName:'INPUT'};
  await host.minute();assert.equal(host.S.weights.a[x],100);
  host.document.activeElement=null;await host.minute();assert.equal(host.S.weights.a[x],130);
  let reads=0;
  const old=phone(data=>{reads++;const reply=send(data);delete reply.sheetWeights;return reply});
  await old.sync();
  const count=reads;await old.minute();
  assert.equal(reads,count);
  old.S.tab='settings';assert.match(old.V.settings(),/before editing the Weights tab/);
  assert.doesNotMatch(old.V.settings(),/Two-way Weights sync on/);
});

test('A sheet update during a linked session keeps the shared bar and actual log intact',async()=>{
  const {a,b,id,tabs,page}=await linkedCrew(2,undefined,true);
  const col=tabs.Weights.rows[0].indexOf('Barbell Bench Press')+1;
  tabs.Weights.getRange(2,col).setValues([[155]]);
  await a.sync();await b.sync();
  assert.equal(a.S.weights.a[id],140);assert.equal(b.S.weights.a[id],140);
  await linkedReps(a,'a',0,8);
  await a.A.finish();
  assert.equal(tabs.Log.rows[1][5],140);
  assert.equal(page.rows[5][10],140);
  assert.equal(a.S.weights.a[id],155);
  assert.equal(tabs.Weights.getRange(2,col).getValue(),155);
});

test('two phones keep conflicting edits until a version-checked choice',async()=>{
  const {send}=backend();
  const a=phone(send),b=phone(send);
  a.S.people=[{id:'p',name:'Test'}];
  await a.sync();
  await b.sync();
  assert.equal(b.S.people[0].name,'Test');
  const baseTs=b.S.cfgTs;
  a.S.people[0].name='A';a.save(1);
  b.S.people[0].name='B';b.save(1);
  await Promise.all([a.sync(),b.sync()]);
  assert.equal(a.S.cfgTs,baseTs+1);
  assert.equal(b.U.conflict,a.S.cfgTs);
  assert.equal(b.S.people[0].name,'B');
  assert.equal(JSON.parse(send().config).people[0].name,'A');
  const oldChoice={phone:true,ts:b.U.conflict};
  a.S.people[0].name='C';a.save(1);await a.sync();
  await b.sync(true,oldChoice);
  assert.equal(JSON.parse(send().config).people[0].name,'C');
  await b.sync(true,{phone:true,ts:b.U.conflict});
  assert.equal(JSON.parse(send().config).people[0].name,'B');
  assert.equal(b.S.cfgDirty,false);
});

test('empty crew cannot erase shared setup, logs still sync and crew can be restored',async()=>{
  const {tabs,send}=backend();
  const p=phone(send);
  await p.sync();
  assert.equal(send().config,'');
  p.S.people=[{id:'p',name:'Test'}];await p.sync();
  const original=send();
  p.S.people=[];p.save(1);
  p.S.queue=[{id:'x',sets:[6]}];await p.sync();
  assert.equal(tabs.Log.rows.length,2);
  assert.equal(send({action:'configV2',baseTs:original.ts,config:{people:[]}}).ok,false);
  assert.equal(send({action:'config',ts:999,config:{people:[]}}).ok,false);
  assert.deepEqual(send(),original);
  await p.sync(true,{phone:false,ts:p.U.conflict});
  assert.equal(p.S.people.length,1);
  assert.equal(p.S.cfgDirty,false);
});

test('extend an existing log beyond grid width, keep total and deduplicate retries',()=>{
  const {tabs,send}=backend();
  send({action:'log',rows:[{id:'old',sets:[1]}]});
  const batch={action:'logV2',rows:[{id:'a',sets:Array(21).fill(3)},{id:'b',sets:[0,2]}]};
  assert.ok(send(batch).ok);
  assert.ok(send(batch).ok);
  const rows=tabs.Log.rows;
  assert.equal(rows.length,4);
  assert.equal(rows[0][28],'Set 21');
  assert.equal(rows[1][8],1);
  assert.equal(rows[2][7],63);
  assert.deepEqual(rows[2].slice(8),batch.rows[0].sets);
  assert.deepEqual(rows[3].slice(7,11),[2,0,2,'']);
});

test('outdated script keeps long workouts queued',async()=>{
  const p=phone(data=>{assert.equal(data,undefined);return {ok:true,ts:0,config:''}});
  p.S.queue=[{id:'x',sets:Array(10).fill(4)}];
  await p.sync();
  assert.equal(p.S.queue.length,1);
  assert.match(p.U.sync,/Update/);
});

test('lost acknowledgements and edits during requests survive retry',async()=>{
  const {send,tabs}=backend();
  let fail=true;
  const p=phone(data=>{
    const reply=send(data);
    if(data?.action==='logV2'&&fail){fail=false;throw Error('offline')}
    if(data?.action==='logV2')p.S.queue.push({id:'later',sets:[5]});
    if(data?.action==='configV2'){p.S.people[0].name='Later';p.save(1)}
    return reply;
  });
  p.S.people=[{id:'p',name:'Before'}];
  p.S.queue=[{id:'a',sets:[1]}];
  await p.sync();assert.equal(p.S.queue.length,1);
  await p.sync();
  assert.equal(tabs.Log.rows.length,2);
  assert.equal(p.S.queue[0].id,'later');
  assert.equal(p.S.cfgDirty,true);
  assert.equal(JSON.parse(send().config).people[0].name,'Before');
  await p.sync();
  assert.equal(JSON.parse(send().config).people[0].name,'Later');
});

test('offline first-contact edits survive a populated sheet and a later retry',async()=>{
  const {send}=backend();
  const a=phone(send),b=phone(send);
  a.S.people=[{id:'a',name:'A'}];await a.sync();
  b.S.people=[{id:'b',name:'B'}];b.save(1);
  await b.sync();await b.sync();
  assert.equal(b.S.people[0].name,'B');
  assert.equal(b.U.conflict,a.S.cfgTs);
  assert.equal(JSON.parse(send().config).people[0].name,'A');
});

test('a lost setup response is acknowledged on retry without another write',async()=>{
  const {send}=backend();
  let writes=0;
  const p=phone(data=>{
    const result=send(data);
    if(data?.action==='configV2'){writes++;throw Error('offline')}
    return result;
  });
  p.S.people=[{id:'p',name:'Test'}];
  await p.sync();
  assert.equal(p.S.cfgDirty,true);
  await p.sync();
  assert.equal(writes,1);
  assert.equal(p.S.cfgDirty,false);
  assert.equal(p.S.cfgTs,send().ts);
});

test('legacy script receives only short rows and only acknowledged IDs leave the queue',async()=>{
  const sent=[];
  const p=phone(data=>{
    if(!data)return {ok:true,ts:0,config:''};
    sent.push(data);
    return {ok:sent.length>1};
  });
  p.S.queue=[{id:'short',sets:Array(8).fill(2)},{id:'long',sets:Array(9).fill(1)}];
  p.S.people=[{id:'a'}];p.save(1);
  await p.sync();
  assert.equal(p.S.queue.length,2);
  await p.sync();
  assert.deepEqual(sent.map(d=>[d.action,...d.rows.map(r=>r.id)]),[['log','short'],['log','short']]);
  assert.equal(p.S.queue.length,1);
  assert.equal(p.S.queue[0].id,'long');
  assert.equal(p.S.cfgDirty,true);
});

test('simultaneous weight edits merge per lifter and exercise without dropping zero',async()=>{
  const {send}=backend();
  const a=phone(send),b=phone(send);
  a.S.people=[{id:'a'},{id:'b'}];
  a.S.weights={a:{x:5,y:2},b:{x:4}};
  await a.sync();await b.sync();
  a.S.weights.a.x=0;a.save(1);
  b.S.weights.a.y=7;b.S.weights.b.x=10;b.save(1);
  await Promise.all([a.sync(),b.sync()]);
  const expected={a:{x:0,y:7},b:{x:10}};
  assert.deepEqual(JSON.parse(send().config).weights,expected);
  await a.sync();
  for(const p of [a,b]){
    assert.deepEqual(JSON.parse(JSON.stringify(p.S.weights)),expected);
    assert.equal(p.S.cfgDirty,false);
    assert.equal(p.U.conflict,null);
  }
});

test('same weight edited differently or missing baseline requires a choice',async()=>{
  const {send}=backend();
  const a=phone(send),b=phone(send);
  a.S.people=[{id:'p'}];a.S.weights={p:{x:5}};
  await a.sync();await b.sync();
  a.S.weights.p.x=8;a.save(1);await a.sync();
  b.S.weights.p.x=9;b.save(1);await b.sync();
  assert.equal(b.U.conflict,a.S.cfgTs);
  assert.equal(b.S.weights.p.x,9);
  delete b.S.cfgBase;b.S.weights.p={x:5,y:10};
  await b.sync();
  assert.equal(b.S.cfgDirty,true);
  assert.deepEqual(JSON.parse(send().config).weights,{p:{x:8}});
});

test('choosing an empty sheet never writes phone setup back',async()=>{
  const {send,tabs}=backend();
  const p=phone(send);
  p.S.people=[{id:'p'}];await p.sync();
  tabs.Config.clear();p.S.weights={p:{x:9}};p.save(1);
  await p.sync();
  assert.equal(p.U.conflict,0);
  await p.sync(true,{phone:false,ts:0});
  assert.equal(send().config,'');
  assert.equal(p.S.cfgDirty,true);
  assert.match(p.U.sync,/no crew/);
});

test('lock timeouts produce JSON errors for reads and writes without releasing an unheld lock',()=>{
  let releases=0;
  const {send}=backend({waitLock(){throw Error('timeout')},releaseLock(){releases++}});
  for(const reply of [send(),send({action:'log',rows:[]})]){
    assert.equal(reply.ok,false);
    assert.match(reply.error,/timeout/);
  }
  assert.equal(releases,0);
});

test('a stale phone defers a weight merge until the current workout ends',async()=>{
  const {send}=backend();
  const a=phone(send),b=phone(send);
  a.S.people=[{id:'p'}];a.S.weights={p:{x:5,y:3}};
  await a.sync();await b.sync();
  a.S.weights.p.x=8;a.save(1);await a.sync();
  b.S.tab='history';b.S.session={};b.S.weights.p.y=10;b.save(1);
  await b.sync();
  assert.equal(b.S.weights.p.x,5);
  assert.equal(b.S.cfgDirty,true);
  b.S.session=null;await b.sync();
  assert.equal(b.S.weights.p.x,8);
  assert.deepEqual(JSON.parse(send().config).weights,{p:{x:8,y:10}});
});

test('one-rep maxes merge between phones alongside weights',async()=>{
  const {send}=backend();
  const a=phone(send),b=phone(send);
  a.S.people=[{id:'p',name:'P'},{id:'q',name:'Q'}];a.save(1);
  await a.sync();await b.sync();
  a.S.weights.p={x:100};a.S.orm.p={x:133.3};a.save(1);
  b.S.weights.q={x:50};b.S.orm.q={x:70};b.save(1);
  await a.sync();await b.sync();
  const sheet=JSON.parse(send().config);
  assert.equal(sheet.weights.p.x,100);
  assert.equal(sheet.orm.p.x,133.3);
  assert.equal(sheet.weights.q.x,50);
  assert.equal(sheet.orm.q.x,70);
  assert.ok(b.U.conflict==null);
  assert.equal(b.S.cfgDirty,false);
  assert.equal(b.S.orm.p.x,133.3);
  await a.sync();
  assert.equal(a.S.orm.q.x,70);
});

test('the same lifter’s one-rep max changed on two phones still asks',async()=>{
  const {send}=backend();
  const a=phone(send),b=phone(send);
  a.S.people=[{id:'p',name:'P'}];a.save(1);
  await a.sync();await b.sync();
  a.S.orm.p={x:120};a.save(1);await a.sync();
  b.S.orm.p={x:140};b.save(1);await b.sync();
  assert.equal(b.U.conflict,a.S.cfgTs);
  assert.equal(JSON.parse(send().config).orm.p.x,120);
});

test('one-rep-max suggestions adjust after a short set and rise only for next time',()=>{
  const p=phone(()=>({}));
  const ex={id:'x',name:'X',bar:45,sets:3,reps:6,top:10,pl:true};
  const s={rir:2,k:1,pct:0,ov:{}};
  p.S.people=[{id:'p',name:'P'}];p.S.exercises=[ex];
  assert.equal(p.suggest(ex,'p',s),0);                 // no estimate yet
  assert.equal(p.learn(ex,'p',100,8,s,false),'');       // first set establishes it quietly
  assert.equal(p.S.orm.p.x,133.3);
  assert.equal(p.suggest(ex,'p',s),100);
  assert.equal(p.learn(ex,'p',100,7,s,false),'');       // inside the range: unchanged
  assert.equal(p.S.orm.p.x,133.3);
  assert.match(p.learn(ex,'p',100,4,s,false),/Next set: 85 lb/); // fell short: lighter straight away
  assert.equal(p.S.orm.p.x,113.3);
  assert.equal(p.S.weights.p.x,85);
  assert.match(p.learn(ex,'p',85,10,s,false),/up to 119/);       // top of range: heavier next workout
  assert.equal(p.S.weights.p.x,85);
  assert.equal(p.suggest(ex,'p',{rir:2,k:0.9}),80);     // deload week is lighter
  assert.equal(p.suggest(ex,'p',{pct:50}),60);          // a trainer percent overrides the formula
  assert.equal(p.learn(ex,'p',110,8,s,true),'');        // hand-set weight inside the range becomes the new basis
  assert.equal(p.suggest(ex,'p',s),110);
  assert.equal(p.learn({...ex,nw:true},'p',0,12,s,false),'');
  assert.equal(p.S.cfgDirty,true);
});

test('effort is read per workout day from the week note',()=>{
  const p=phone(()=>({}));
  assert.equal(p.effort('2-3 RIR · Tuesday 3-4 RIR','Monday · Push'),2.5);
  assert.equal(p.effort('2-3 RIR · Tuesday 3-4 RIR','Tuesday · Accessories'),3.5);
  assert.equal(p.effort('2 RIR · Tuesday 3-4 RIR','Friday · Legs'),2);
  assert.equal(p.effort('','Anything'),2);
});

test('groups pick their own people, workouts, week by date and preset weights',()=>{
  const p=phone(()=>({}));
  p.S.people=[{id:'a',name:'A'},{id:'b',name:'B'}];
  p.S.workouts=[{id:'w1',name:'One',ex:['x']},{id:'w2',name:'Two',ex:['x']}];
  p.S.program={name:'Old',weeks:[{phase:'P',note:'2 RIR'}]};
  assert.equal('groups' in p.cfg(),false);              // unused features leave the shared setup unchanged
  assert.equal(p.gPeople().length,2);
  p.A.addG();p.A.addG();
  const [all,g]=p.S.groups;
  assert.deepEqual([...all.people],['a','b']);            // the first group starts with everyone and the current plan
  assert.equal(all.program.weeks.length,1);
  g.people=['b'];g.workouts=['w2'];g.presets={x:50};
  g.program.weeks=[1,2,3,4].map(n=>({phase:'Week '+n,note:'2 RIR'}));
  p.S.group=g.id;
  assert.deepEqual(p.gPeople().map(x=>x.name),['B']);
  assert.deepEqual(p.gWorkouts().map(x=>x.name),['Two']);
  assert.equal(p.wk(),1);
  g.start=new Date(Date.parse(p.today())-15*864e5).toISOString().slice(0,10);
  assert.equal(p.wk(),3);                                 // 15 days after the start is week 3
  g.start=new Date(Date.parse(p.today())-90*864e5).toISOString().slice(0,10);
  assert.equal(p.wk(),4);                                 // past the end stays on the last week
  assert.equal(p.wOf('b','x'),50);                        // group preset until the lifter has a weight
  p.S.weights.b={x:60};
  assert.equal(p.wOf('b','x'),60);
  assert.equal(p.cfg().groups.length,2);
});

test('a locked phone opens Plan offline and retains its session and pending rows',()=>{
  const stored={value:JSON.stringify({pin:'old',tr:false,session:{name:'Active',ex:[]},queue:[{id:'pending'}],history:[{id:'past'}]})};
  const p=phone(undefined,{stored}),saved=JSON.parse(stored.value);
  assert.equal('pin' in saved||'tr' in saved,false);
  assert.equal(saved.session.name,'Active');
  assert.equal(saved.queue[0].id,'pending');
  assert.equal(saved.history[0].id,'past');
  assert.match(p.V.workouts(),/Calendar/);
  assert.match(p.V.people(),/newP/);
  assert.doesNotMatch(p.V.settings(),/Trainer PIN|newPin|pinIn|setPin/);
});

test('sync removes only the old PIN and preserves other shared fields',async()=>{
  const {send}=backend(),p=phone(send);
  const setup={...p.cfg(),people:[{id:'a',name:'A'}],extra:'keep'};
  send({action:'configV2',baseTs:0,config:{...setup,pin:'old'}});
  await p.sync();
  assert.deepEqual(JSON.parse(send().config),JSON.parse(JSON.stringify(setup)));
  assert.equal('pin' in p.cfg(),false);
  assert.equal(p.S.people[0].name,'A');
  assert.equal(p.S.cfgDirty,false);
});

test('a previously locked phone keeps its sync address and can install Hybrid after the first crew sync',async()=>{
  const {send,tabs}=backend();
  const stored={value:JSON.stringify({pin:'old',tr:false,needInit:true,settings:{...phone().S.settings,syncUrl:'mock'},
    people:['A','B','C'].map(id=>({id,name:'Example '+id}))})};
  const p=phone(send,{stored,confirm:()=>true});
  const migrated=JSON.parse(stored.value);
  assert.equal(migrated.settings.syncUrl,'mock');
  assert.equal('pin' in migrated||'tr' in migrated,false);
  // A restored address starts sync during page load, before phone() returns.
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(tabs.Weights);
  p.U.plan='setup';
  assert.match(p.V.workouts(),/Install 12-week Hybrid PPL/);
  p.A.hybrid();
  await p.sync();
  const config=JSON.parse(send().config);
  assert.equal('pin' in config||'syncUrl' in config.settings,false);
  assert.deepEqual(config.groups.find(g=>g.program.hybrid).people,['A','B','C']);
  assert.deepEqual(tabs.Weights.rows.slice(1).map(row=>row[0]),['Example A','Example B','Example C']);
  assert.equal(tabs.Log,undefined);
  assert.equal(p.S.settings.syncUrl,'mock');
});

test('PIN cleanup does not overwrite concurrent crew edits',async()=>{
  const {send}=backend();
  const p=phone(body=>{
    if(body?.action==='configV2')send({...body,config:{...body.config,people:[{id:'b',name:'B'}]}});
    return send(body);
  });
  send({action:'configV2',baseTs:0,config:{...p.cfg(),people:[{id:'a',name:'A'}],pin:'old'}});
  await p.sync();
  assert.equal(p.S.people[0].name,'B');
  assert.equal(JSON.parse(send().config).people[0].id,'b');
});

test('program week ranges parse and format',()=>{
  const p=phone();
  assert.deepEqual([...p.parseWeeks('1-3, 5')],[1,2,3,5]);
  assert.equal(p.wkStr([5,1,2,3]),'1-3, 5');
  assert.equal(p.wkStr(undefined),'');
});

test('exercise animations match by name, can be overridden and draw every move',()=>{
  const p=phone(()=>({}));
  const expect={'Barbell Row':'barrow','Push-up':'pushup','Chin-up':'pullup','Reverse Lunge':'lunge','Barbell Bench Press':'bench','Incline Barbell Bench Press':'incline','Seated Barbell Shoulder Press':'ohp','Cable Fly':'fly',
    'DB Lateral Raise':'lateral','Cable Crunch':'crunch','DB Front Raise':'front','DB Curl':'curl','Overhead Cable Triceps Extension (Tue)':'triext',
    'Standing Calf Raise':'calf','Back Extension':'backext','Reverse Crunch':'revcrunch','Neutral-Grip Lat Pulldown':'pulldown',
    'Chest-Supported DB Row':'prow','Single-Arm Cable Lat Row':'cablerow','Straight-Arm Cable Pulldown':'sapd','DB Hammer Curl':'curl',
    'Hack Squat':'squat','Leg Press':'legpress','Machine Romanian Deadlift':'hinge','Leg Extension':'legext','Hamstring Curl':'legcurl','Plank':''};
  for(const name in expect)assert.equal(p.animKey({name}),expect[name],name);
  assert.equal(p.animKey({name:'Plank',anim:'crunch'}),'crunch');      // trainer's choice wins
  assert.equal(p.animKey({name:'Barbell Bench Press',anim:'none'}),'');
  assert.equal(p.animKey({name:'Barbell Bench Press',anim:'gone'}),'bench'); // unknown choice falls back to the name
  for(const key of Object.keys(p.ANIM)){
    const moving=p.animSVG(key),still=p.animSVG(key,'b');
    assert.match(moving,/^<svg class="anim"/,key);
    assert.ok(moving.includes('<animate'),key+' should move');
    assert.ok(!still.includes('<animate'),key+' still pose');
    assert.ok(!/NaN|undefined/.test(moving+still),key+' has a missing joint');
  }
  assert.equal(p.animSVG('nope'),'');
});

test('exercise poses keep planted contacts and rotating joints through each rep',()=>{
  const {pose,animKey,demoCard,U}=phone(()=>({}));
  assert.equal(animKey({anim:'constructor',name:'Squat'}),'squat');
  for(let i=0;i<=40;i++){
    const t=i/40;
    for(const key of ['squat','hinge','lunge','pushup','pullup','bench','curl','legext']){
      const p=pose(key,t),start=pose(key,0);
      for(const joint of Object.values(p))assert.ok(joint.every(Number.isFinite),key);
      if(key!=='pullup'&&key!=='legext')assert.deepEqual(p.foot,start.foot,key);
      if(key==='pushup'||key==='pullup')assert.deepEqual(p.hand,start.hand,key);
      if(key==='curl')assert.ok(Math.hypot(p.hand[0]-p.elbow[0],p.hand[1]-p.elbow[1])>19);
      if(key==='squat')assert.ok(Math.abs(Math.hypot(p.hip[0]-p.knee[0],p.hip[1]-p.knee[1])-22.25)<.01);
    }
  }
  // The workout demo is always on: it animates at one speed and has no controls.
  const card=demoCard({name:'Squat'});
  assert.match(card,/^<div class="demoStage" data-move="squat"/);
  assert.match(card,/<animate/);
  assert.match(card,/dur="3.2s"/);
  assert.doesNotMatch(card,/<button|<input|data-act=|repTime|Show move/);
});

test('all animated limbs share a closed timeline with ordered keyframes',()=>{
  const {ANIM,animSVG}=phone(()=>({}));
  for(const key of Object.keys(ANIM)){
    const svg=animSVG(key);
    assert.match(svg,/<animateTransform type="rotate"/,key);
    const timelines=new Set();
    for(const [,values,times] of svg.matchAll(/<animate[^>]*values="([^"]+)"[^>]*keyTimes="([^"]+)"/g)){
      timelines.add(times);
      const frames=values.split(';'),ticks=times.split(';').map(Number);
      assert.equal(frames.length,ticks.length,key);
      assert.equal(frames[0],frames.at(-1),key);
      assert.equal(ticks[0],0);
      assert.equal(ticks.at(-1),1);
      assert.ok(ticks.every((t,i)=>!i||t>ticks[i-1]),key);
    }
    assert.equal(timelines.size,1,key);
  }
});

test('3D joint lengths and bone orientations stay continuous through every exercise',()=>{
  const {athlete3D,ANIM}=phone(()=>({}));
  const distance=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
  assert.deepEqual(Object.keys(athlete3D.view).sort(),Object.keys(ANIM).sort());
  for(const key of Object.keys(ANIM)){
    let previous;
    for(let i=0;i<=100;i++){
      const {arms,legs,bones}=athlete3D.rig(key,i/100);
      for(const {shoulder,elbow,hand} of arms){
        assert.ok(Math.abs(distance(shoulder,elbow)-2.6)<.11,key+' upper arm');
        assert.ok(Math.abs(distance(elbow,hand)-3.25)<.11,key+' grip');
      }
      for(const {hip,knee,ankle} of legs){
        assert.ok(Math.abs(distance(hip,knee)-4.28)<.14,key+' thigh');
        assert.ok(Math.abs(distance(knee,ankle)-4.55)<.14,key+' shin');
      }
      for(let j=0;j<13;j++){
        assert.ok(bones[j].every(Number.isFinite),key);
        if(previous)assert.ok(distance(bones[j].slice(0,9),previous[j].slice(0,9))<.35,key+' rotation discontinuity');
      }
      previous=bones;
    }
  }
});

test('3D lift paths, planted contacts and starting positions',()=>{
  const {athlete3D:{rig},animKey,motionPlayer}=phone(()=>({}));
  assert.equal(animKey({name:'Barbell Deadlift'}),'deadlift');
  assert.equal(animKey({name:'Romanian Deadlift'}),'hinge');
  assert.equal(motionPlayer.position('deadlift',0),1);
  assert.equal(rig('deadlift',1).bar[1],2.25);
  for(let i=0;i<=30;i++){
    const t=i/30,squat=rig('squat',t);
    assert.ok(Math.abs(squat.bar[2]-rig('squat',0).bar[2])<.18);
    assert.equal(rig('deadlift',t).bar[2],rig('deadlift',0).bar[2]);
    for(const key of ['squat','bench','deadlift','lunge','barrow','pushup']){
      const p=rig(key,t),start=rig(key,0);
      for(const j of [0,1]){
        assert.deepEqual(p.legs[j].ankle,start.legs[j].ankle,key);
        if(key==='pushup')assert.deepEqual(p.arms[j].hand,start.arms[j].hand);
      }
    }
  }
});

test('the session demo uses the selected lifter, actual plates and original set after editing',()=>{
  const {S,U,A,vSession,athlete3D}=phone(()=>({}));
  const ex=S.exercises[0],id=ex.id;
  S.people=[{id:'p',name:'Demo A'},{id:'q',name:'Demo B'}];
  S.weights={p:{[id]:185},q:{[id]:135}};
  U.present=['p','q'];U.workout=S.workouts[0].id;U.demo=true;
  A.start();
  const shown=()=>JSON.parse(decodeURIComponent(vSession().match(/data-load="([^"]+)"/)[1]));
  const first=shown();
  assert.equal(first.actual,185);
  assert.deepEqual(first.stack,[45,25]);
  const disks=athlete3D.rig('squat',.6,first).gear.filter(x=>x[5]);
  assert.deepEqual(Array.from(disks,d=>d[5]),first.colors.concat(first.colors));
  A.sel({pid:'q'});assert.deepEqual(shown().stack,[45]);
  A.sel({pid:'p'});A.set({pid:'p',j:0});
  assert.equal(shown().actual,135);
  S.weights.p[id]=225;
  A.set({pid:'q',j:0});
  assert.equal(shown().number,2);
  assert.deepEqual(shown().stack,[45,45]);
  A.set({pid:'p',j:0});
  assert.deepEqual(shown(),first);
  A.rClear();assert.equal(S.session.loads[id].p.length,0);
});

test('kg inventory, empty bar and unloaded demos never invent plates',()=>{
  const {S,athlete3D,rowsFor,demoLoad}=phone(()=>({}));
  const ex=S.exercises[0];
  S.people=[{id:'p',name:'Demo'}];S.session={present:['p']};
  S.settings.unit='kg';S.settings.plates=[[20,2],[5,2]];ex.bar=20;
  const config=w=>{
    S.weights.p={[ex.id]:w};
    return demoLoad(ex,rowsFor(ex).rows[0],1);
  };
  const loaded=config(72);
  assert.equal(loaded.unit,'kg');assert.equal(loaded.actual,70);
  assert.deepEqual([...loaded.stack],[20,5]);
  for(const key of ['squat','bench','incline','ohp','deadlift','hinge','barrow','legpress']){
    const plates=load=>athlete3D.rig(key,.25,load).gear.filter(item=>item[5]);
    assert.equal(plates(loaded).length,4,key);
    assert.equal(plates(config(20)).length,0,key);
  }
  ex.nw=true;assert.equal(config(72).actual,0);
  ex.nw=false;ex.pl=false;ex.name='DB Bench Press';
  assert.ok(config(15).dumbbells);
  const db=w=>athlete3D.rig('bench',.25,config(w)).gear.filter(g=>g[3]===8&&g[4]!==0);
  assert.equal(db(0).length,0);
  assert.equal(db(10).length,4);
  assert.ok(db(20)[0][2]>db(10)[0][2]);
});


test('every demo names and draws its muscle targets in the player and SVG fallback',()=>{
  const {ANIM,targets,targetText,U,demoCard,animSVG}=phone(()=>({}));
  assert.deepEqual(Object.keys(targets).sort(),Object.keys(ANIM).sort());
  for(const key of Object.keys(ANIM)){
    const label=targetText(key);
    assert.ok(label && !label.includes('undefined'),key);
    assert.ok(demoCard({name:'Test',anim:key}).includes('data-move="'+key+'"'),key);
    for(const still of ['a','b',null])assert.match(animSVG(key,still),/#ef343d/,key);
  }
  assert.equal(targetText('curl'),'Biceps');
  assert.equal(targetText('legcurl'),'Hamstrings');
  assert.equal(targetText('legext'),'Quadriceps');
  assert.equal(targetText('triext'),'Triceps');
});

test('muscle masks distinguish opposing surfaces and mirror across both limbs',()=>{
  const {athlete3D}=phone(()=>({}));
  function sample(point,arm){
    const fields={};
    athlete3D.anatomy(point,arm,(name,value)=>{fields[name]=value});
    for(const w of Object.values(fields))assert.ok(w>=0&&w<=1);
    return fields;
  }
  for(const sign of [-1,1]){
    const front=sample([sign*2.86,4.96,.63],1),back=sample([sign*2.86,4.96,-.23],1);
    assert.ok(front.biceps>.8 && !front.triceps);
    assert.ok(back.triceps>.8 && !back.biceps);
    const thigh=sample([sign*1.34,-.91,.79],0),ham=sample([sign*1.34,-.91,-.48],0);
    assert.ok(thigh.quads>.8 && !thigh.hamstrings);
    assert.ok(ham.hamstrings>.8 && !ham.quads);
    assert.ok(sample([sign*.96,5.6,1.17],0).chest>.8);
    assert.ok(sample([sign*1.15,4.46,-.87],0).lats>.8);
  }
  assert.deepEqual(sample([.25,8.48,1.3],0),{});
});


test('rep timing stays continuous and returns to the same pose across the loop',()=>{
  const {ANIM,motionPlayer}=phone(()=>({}));
  for(const name of Object.keys(ANIM)){
    const at=x=>motionPlayer.position(name,x);
    assert.equal(at(0),at(1),name);
    let last=at(0),turns=0,direction=0;
    for(let i=1;i<=400;i++){
      const t=at(i/400),delta=t-last;
      assert.ok(t>=0 && t<=1 && Math.abs(delta)<.02,name);
      if(Math.abs(delta)>1e-7){
        if(direction && Math.sign(delta)!==direction)turns++;
        direction=Math.sign(delta);
      }
      last=t;
    }
    assert.equal(turns,1,name);
  }
});

test('the workout demo shows the animation with the bar picture, weight line and targets, and no controls',()=>{
  const {demoCard,demoLoad}=phone(()=>({}));
  const curl={name:'DB Curl',pl:false};
  const html=demoCard(curl,demoLoad(curl,{actual:35},2),'Demo');
  assert.match(html,/^<div class="demoStage" data-move="curl"/);
  assert.doesNotMatch(html,/<button|<input|data-act=|Hide red|repTime|Show move/);
  assert.match(html,/Demo · Set 2/);
  assert.match(html,/<b>35 lb<\/b>/);
  assert.match(html,/<b>Targets<\/b> Biceps/);
  assert.doesNotMatch(html,/demoBar|demoPlates/);          // no plate math, so no bar picture or plate chips
  const load=JSON.parse(decodeURIComponent(html.match(/data-load="([^"]+)"/)[1]));
  assert.equal(load.actual,35);
  assert.equal(load.number,2);
  const bench={name:'Bench Press',pl:true,bar:45};
  const withBar=demoCard(bench,demoLoad(bench,{actual:185,stack:[45,25]},1),'Demo','<svg class="bar"></svg>');
  const order=['demoStage','demoBar','demoLoad','muscleLegend'].map(c=>withBar.indexOf('class="'+c+'"'));
  assert.deepEqual(order,[...order].sort((a,b)=>a-b));      // animation, bar picture, weight line, targets
  assert.ok(order.every(n=>n>=0));
  assert.match(withBar,/demoPlates.*>45<.*>25</);
  assert.equal(demoCard({name:'Unmatched move'}),'');
});

test('the bar picture moves up beside the animation, and stays in the lifter card when there is none',()=>{
  const p=phone(()=>({}));
  p.S.people=[{id:'a',name:'A'},{id:'b',name:'B'}];
  p.S.exercises=[{id:'x',name:'Bench Press',bar:45,sets:3,reps:6,top:10,pl:true},{id:'y',name:'Zercher Carry',bar:45,sets:3,reps:6,top:10,pl:true}];
  p.S.weights={a:{x:185,y:185},b:{x:135,y:135}};
  p.S.session={id:'s',date:p.today(),name:'T',present:['a','b'],ex:['x','y'],cur:'x',sets:{},sw:{},ov:{},msg:{}};
  let html=p.vSession();
  assert.equal(html.match(/<svg class="bar"/g).length,1);
  assert.ok(html.indexOf('class="demoBar"')>html.indexOf('class="demoStage"'));
  assert.ok(html.indexOf('class="demoBar"')<html.indexOf('class="hero"'));
  assert.ok(html.indexOf('<svg class="bar"')<html.indexOf('class="hero"'));
  p.S.session.cur='y';                                       // no animation matches this name
  html=p.vSession();
  assert.equal(html.match(/<svg class="bar"/g).length,1);
  assert.doesNotMatch(html,/demoStage|demoBar/);
  assert.ok(html.indexOf('<svg class="bar"')>html.indexOf('class="hero"'));
});

test('a barbell move without plate math still shows plates close to its weight on the 3D bar',()=>{
  const {demoLoad}=phone(()=>({}));
  const rdl={name:'Machine Romanian Deadlift',pl:false};
  let load=demoLoad(rdl,{actual:135},1);
  assert.deepEqual([...load.stack],[45]);                    // 135 on a 45 lb bar
  assert.equal(load.bar,null);                               // not presented as an exact stack
  assert.equal(load.colors.length,1);
  load=demoLoad(rdl,{actual:138},1);
  assert.deepEqual([...load.stack],[45]);                    // rounds down to what plates can make
  assert.deepEqual([...demoLoad(rdl,{actual:40},1).stack],[]);
  assert.deepEqual([...demoLoad(rdl,{actual:0},1).stack],[]);
  assert.deepEqual([...demoLoad({name:'DB Bench Press',pl:false},{actual:60},1).stack],[]);   // dumbbells
  assert.deepEqual([...demoLoad({name:'Cable Fly',pl:false},{actual:40},1).stack],[]);        // not a bar
  assert.deepEqual([...demoLoad({name:'Back Extension',nw:true},{actual:0},1).stack],[]);
});

test('calendar follows weekday names, explicit days, group boundaries and week filters',()=>{
  const p=phone(()=>({})),{S,A,datedPlan}=p;
  const [a,b]=S.workouts;
  a.name='Monday · Strength';b.weekday=3;b.weeks=[2];
  assert.equal(datedPlan('2026-03-09').workout.id,a.id);
  assert.equal('schedule' in p.cfg(),false);
  A.addG();
  const group=S.groups[0];group.start='2026-03-02';
  group.program.weeks=[{phase:'Volume'},{phase:'Strength',pct:80}];
  assert.equal(datedPlan('2026-03-04').workout,undefined);
  assert.equal(datedPlan('2026-03-11').workout.id,b.id);
  assert.equal(datedPlan('2026-03-11').phase.pct,80);
  assert.equal(datedPlan('2026-03-16').choices.length,0);
  a.weekday=-1;assert.equal(datedPlan('2026-03-09').workout,undefined);
  p.U.date='2026-03-09';p.saveDay({id:b.id});
  assert.equal(datedPlan(p.U.date).workout.id,b.id);
  A.addG();A.pickG({id:S.groups[1].id});
  assert.equal(datedPlan(p.U.date).workout,undefined);
});

test('a one-day order syncs, starts on Today and leaves the template and active session alone',()=>{
  const p=phone(()=>({})),q=phone(()=>({}));
  p.S.people=[{id:'x',name:'Demo'}];
  const w=p.S.workouts[0],original=[...w.ex];
  p.saveDay({id:w.id});
  p.A.dateExercise({op:'down',i:'0'});
  p.A.dateExercise({op:'remove',i:'2'});
  q.applyCfg(JSON.parse(JSON.stringify(p.cfg())));
  q.vStart();q.A.start();
  assert.deepEqual([...q.S.session.ex],[original[1],original[0]]);
  assert.equal(q.S.session.cur,original[1]);
  assert.deepEqual([...w.ex],original);
  q.saveDay({rest:true});q.vStart();assert.equal(q.U.workout,null);
  assert.equal(q.S.session.ex.length,2);
  q.A.resetDate();assert.equal('schedule' in q.cfg(),false);
});

test('trainer maxes use shared estimates, filter members and escape names',()=>{
  const p=phone(()=>({})),{S,U,A,V}=p;
  S.people=[{id:'x',name:'<Demo>'},{id:'y',name:'Other'}];A.addG();
  S.groups[0].people=['x'];U.plan='max';
  S.orm.x={[S.exercises[0].id]:205};
  assert.match(V.workouts(),/value="205"/);
  assert.match(V.workouts(),/&lt;Demo&gt;/);
  assert.doesNotMatch(V.workouts(),/Other/);
  U.maxMode='member';S.exercises[1].nw=true;
  assert.doesNotMatch(V.workouts(),/Bench Press/);
  assert.match(V.workouts(),/maxLine/);
});

test('live demos follow member models without changing load calculations',()=>{
  const {S,U,A,vSession,cfg,animSVG}=phone(()=>({})),id=S.exercises[0].id;
  S.people=[{id:'x',name:'Demo A'},{id:'y',name:'Demo B',model:'female'}];
  S.weights={x:{[id]:135},y:{[id]:135}};U.present=['x','y'];U.workout=S.workouts[0].id;U.demo=true;
  A.start();
  function current(pid){A.sel({pid});return JSON.parse(decodeURIComponent(vSession().match(/data-load="([^"]+)"/)[1]))}
  const a=current('x'),b=current('y');
  assert.equal(a.model,'male');assert.equal(b.model,'female');
  assert.deepEqual(a.stack,b.stack);
  assert.equal(cfg().people[1].model,'female');
  assert.notEqual(animSVG('squat','b',a),animSVG('squat','b',b));
});

test('crew sync status and conflict prompts keep connection details out of normal use',()=>{
  const {S,U,V,conflictCard}=phone(()=>({}));
  S.people=[{id:'p',name:'Demo'}];S.queue=[{}];S.cfgDirty=true;
  for(const view of [V.settings,V.history]){
    const html=view();
    assert.match(html,/1 workout entry waiting to sync/);
    assert.match(html,/Crew changes pending/);
    assert.doesNotMatch(html,/Google|Apps Script|spreadsheet/i);
  }
  assert.match(V.settings(),/<details class="card"><summary class="sm">Advanced connection settings/);
  assert.match(V.settings(),/syncAddress/);
  U.conflict=123;
  assert.match(conflictCard(),/Use the crew’s version/);
  assert.match(conflictCard(),/this device’s version for everyone/);
  S.session={};
  assert.doesNotMatch(conflictCard(),/data-act="resolve"/);
  S.settings.syncUrl='';
  assert.match(V.history(),/Saved on this device only/);
  assert.doesNotMatch(V.history(),/Sync now/);
});

test('outside the program dates no week applies on Today, matching the calendar',()=>{
  const p=phone(()=>({}));
  p.S.people=[{id:'a',name:'A'}];
  p.S.workouts=[{id:'w',name:'Lift',ex:['x']}];
  p.S.exercises=[{id:'x',name:'Bench Press',bar:45,sets:3,reps:6,top:10,pl:true}];
  p.S.program={name:'P',weeks:[{phase:'Base',note:'2 RIR'},{phase:'Deload',note:'3 RIR'}]};
  p.A.addG();
  const g=p.S.groups[0],day=n=>new Date(Date.parse(p.today())+n*864e5).toISOString().slice(0,10);
  assert.equal(p.outsideProgram(),0);                    // no start date: the stored week applies
  assert.equal(p.pweek().phase,'Base');
  g.start=day(-8);
  assert.equal(p.outsideProgram(),0);
  assert.equal(p.pweek().phase,'Deload');                 // second week by date
  g.start=day(-60);
  assert.equal(p.outsideProgram(),1);                     // finished
  assert.equal(p.pweek(),null);
  assert.equal(p.datedPlan(p.today()).outside,true);
  assert.match(p.vStart(),/Program ended/);
  assert.doesNotMatch(p.vStart(),/Deload/);
  g.start=day(10);
  assert.equal(p.outsideProgram(),-1);                    // not started
  assert.equal(p.pweek(),null);
  assert.match(p.vStart(),/Program starts/);
  p.A.start();
  assert.equal(p.S.session.name,'Lift');                  // no week prefix and no deload factor
  assert.equal(p.S.session.k,1);
  p.S.session=null;
  p.U.week=2;                                             // viewing a week still works
  assert.equal(p.outsideProgram(),0);
  assert.equal(p.pweek().phase,'Deload');
});

test('the 3D model ships as its own cached file and the app avoids newer-only browser features',()=>{
  const page=fs.readFileSync('index.html','utf8'),worker=fs.readFileSync('sw.js','utf8');
  assert.ok(page.length<400000,'index.html should stay small: '+page.length);
  assert.match(page,/<script src="athlete-model\.js" defer/);
  assert.match(worker,/athlete-model\.js/);
  assert.doesNotMatch(app,/Object\.hasOwn\(|\.at\(|structuredClone|findLast|toSorted/);
  const scope={};
  new Function('window',fs.readFileSync('athlete-model.js','utf8'))(scope);
  assert.equal(scope.ATHLETE_MODEL.mesh.n,55946);
  assert.ok(scope.ATHLETE_MODEL.complexion.length&&scope.ATHLETE_MODEL.shapeDelta.length);
  const p=phone(()=>({}));
  assert.equal(p.athlete3D.create({getContext(){throw Error('should not be reached without the model')}}),null);
});

test('deferred model upgrades the open workout in place while editing weights or reps',()=>{
  assert.match(fs.readFileSync('index.html','utf8'),/<script src="athlete-model\.js" defer id="athleteModel"/);
  for(const [editor,value] of [['wIn','185'],['rIn','11']]){
    const stage={dataset:{move:'squat'}},input={value};
    const p=phone(()=>({}));
    p.document.querySelector=selector=>{
      if(selector==='.demoStage')return stage;
      if(selector==='#'+editor)return input;
      assert.fail('Unexpected redraw or lookup '+selector);
    };
    if(editor==='wIn')p.U.sheet={val:135};
    else p.U.reps={val:8};
    const calls=[];
    p.motionPlayer.mount=(...args)=>calls.push(args);
    p.modelScript.dispatchEvent(new Event('load'));
    assert.deepEqual(calls,[[stage,'squat',true]]);
    assert.equal(input.value,value);
  }
});

test('model readiness respects closed demos and the currently playing Plan preview',()=>{
  const calls=[];
  let active=null;
  const p=phone(()=>({}));
  p.document.querySelector=selector=>{
    if(selector==='.previewMove[aria-pressed=true]')return active;
    if(selector==='.demoStage')return null;
    assert.fail('Unexpected redraw or lookup '+selector);
  };
  p.motionPlayer.mount=(...args)=>calls.push(args);
  p.modelScript.dispatchEvent(new Event('load'));
  assert.equal(calls.length,0);
  active={dataset:{key:'curl'}};
  p.modelScript.dispatchEvent(new Event('load'));
  assert.deepEqual(calls,[[active,'curl',true,true]]);
});

test('the loading view preserves inside-out order, duplicates and outer removal cues',()=>{
  const {S,barSVG}=phone();
  S.settings.unit='kg';
  const svg=barSVG([10,20,20,1.25],2);
  assert.match(svg,/aria-label="10, 20, 20, 1.25 kg per side, inside to outside"/);
  const plates=svg.split('data-weight="').slice(1);
  assert.deepEqual(plates.map(part=>part.split('"')[0]),['10','20','20','1.25']);
  assert.deepEqual(plates.map(part=>part.includes('stroke="#fff" stroke-width="2.3"')),[false,false,true,true]);
  assert.match(svg,/>KG<\/text>/);
});

test('the loading view fits an empty sleeve and long custom stacks',()=>{
  const {barSVG}=phone();
  const empty=barSVG([],0),heavy=barSVG(Array(24).fill(45),0);
  assert.match(empty,/aria-label="Empty sleeve"/);
  assert.doesNotMatch(empty,/data-weight/);
  assert.doesNotMatch(empty+heavy,/NaN|Infinity|undefined/);
  const width=svg=>Number(svg.match(/viewBox="0 -78 ([\d.]+)/)[1]);
  assert.ok(width(heavy)>width(empty));
  assert.equal(heavy.match(/data-weight="45"/g).length,24);
});

test('a member swap pulls outside-in and adds inside-out without moving shared plates',()=>{
  const {slidePlates,tick,window}=phone();
  function diagram(pid,weights){
    const parts=[];
    function plate(weight,x){
      const steel={style:{},querySelector:()=>({setAttribute(){}})};
      return {dataset:{weight,x},classList:{add(){}},querySelector:()=>steel,
        cloneNode:()=>plate(weight,x),remove(){this.removed=true},
        setAttribute(k,v){if(k==='transform')this.position=parseFloat(v.slice(10))}};
    }
    weights.forEach((w,i)=>parts.push(plate(w,130+i*30)));
    return {dataset:{pid,ex:'squat',tip:321,collar:100},isConnected:true,
      querySelectorAll:()=>parts,appendChild:p=>parts.push(p),parts,
      visible:()=>parts.filter(p=>!p.removed&&!(p.position>340)).map(p=>p.dataset.weight)};
  }
  const a=diagram('a',[45,25,10]),b=diagram('b',[45,5,5]);
  slidePlates(a,b);
  tick(0);assert.deepEqual(b.visible(),[45,25,10]);
  tick(450);assert.deepEqual(b.visible(),[45,25]);
  tick(900);assert.deepEqual(b.visible(),[45]);
  tick(1350);assert.deepEqual(b.visible(),[45,5]);
  tick(1800);assert.deepEqual(b.visible(),[45,5,5]);
  assert.equal(b.parts[0].position,undefined);
  window.matchMedia=()=>({matches:true});
  const empty=diagram('c',[]);
  slidePlates(a,empty);
  assert.deepEqual(empty.visible(),[]);
});

test('members with different stacks share the same sleeve and framing',()=>{
  const {barSVG}=phone();
  const rows=[{stack:[45,45,25,10,5,2.5]},{stack:[]}];
  const layout=r=>barSVG(r.stack,0,rows).match(/data-tip="[^"]+" data-collar="[^"]+" viewBox="[^"]+"/)[0];
  assert.equal(layout(rows[0]),layout(rows[1]));
});

function hybridPhone(send=backend().send){
  const dialogs={accepted:true,alerts:[]};
  const p=phone(send,{confirm:()=>dialogs.accepted,alert:m=>dialogs.alerts.push(m)});
  p.S.settings.syncUrl='';
  p.S.people=[{id:'a',name:'Example A'},{id:'b',name:'Example B'}];
  p.A.hybrid();
  return {...p,dialogs};
}

function beginHybrid(p,index=0,week=1){
  p.S.tab='today';
  p.U.present=['a','b'];
  p.U.week=week;
  p.U.workout=p.gWorkouts()[index].id;
  p.A.start();
  return p.S.session;
}

// Use the same midpoint tap and correction path as the phone.
function logReps(p,pid,reps){
  const id=p.S.session.cur;
  for(const n of reps){
    const j=p.S.session.sets[id]?.[pid]?.length||0;
    p.A.set({pid,j});
    p.A.set({pid,j});
    p.fields['#rIn'].value=n;
    p.A.rDone();
  }
}

test('Hybrid install is optional and preserves earlier templates, exercise IDs and logs',()=>{
  let accept=false;
  const p=phone(()=>({}),{confirm:()=>accept,alert:()=>{}}),{S,A}=p;
  S.people=[{id:'a',name:'Example'}];
  const old=S.exercises[0];
  old.name='  BARBELL bench press ';old.sets=5;old.bar=35;
  S.weights.a={[old.id]:135};
  S.orm.a={[old.id]:200};
  S.schedule={'2026-03-10':{rest:true}};
  S.program={weeks:[{phase:'Other'}]};
  S.history=[{id:'hist'}];S.queue=[{id:'pending'}];
  A.hybrid();assert.equal(S.groups.length,0);
  accept=true;S.session={id:'unfinished'};A.hybrid();assert.equal(S.groups.length,0);
  assert.equal(S.session.id,'unfinished');
  S.session=null;
  const previous=JSON.stringify(p.cfg());
  A.hybrid();A.hybrid();
  assert.equal(S.groups.length,2);
  const [original,hybrid]=S.groups;
  assert.equal(p.grp(),hybrid);
  assert.equal(JSON.stringify(original.schedule),JSON.stringify(S.schedule));
  assert.equal(original.program.weeks[0].phase,'Other');
  assert.equal(hybrid.schedule,undefined);
  assert.equal(p.gWorkouts()[0].ex[0],old.id);
  assert.equal(hybrid.program.hybrid[old.id].sets,3);
  assert.equal(old.sets,5);assert.equal(old.bar,35);
  assert.equal(S.weights.a[old.id],135);assert.equal(S.orm.a[old.id],200);
  assert.equal(S.history[0].id,'hist');assert.equal(S.queue[0].id,'pending');
  assert.equal(S.cfgDirty,true);
  A.pickG({id:original.id});
  assert.equal(JSON.stringify(p.gWorkouts()),JSON.stringify(JSON.parse(previous).workouts));
  assert.equal(p.datedPlan('2026-03-10').rest,true);
});

test('Hybrid setup offers only Mondays and browsing never changes the saved start date',()=>{
  const p=hybridPhone(),{A,U,S}=p,g=p.grp();
  U.plan='setup';g.start='2026-12-14';S.cfgDirty=false;
  A.toggleStart();
  const dates=()=>Array.from(p.V.workouts().matchAll(/data-act="setHybridStart" data-date="([^"]+)"/g),m=>m[1]);
  assert.deepEqual(dates(),['2026-12-07','2026-12-14','2026-12-21','2026-12-28']);
  assert.match(p.V.workouts(),/Mon, Dec 14 <span>Week 2 · Dec 21/);
  assert.doesNotMatch(p.V.workouts(),/id="hybridStart" type="date"/);
  A.startMonth({d:'1'});
  assert.deepEqual(dates(),['2027-01-04','2027-01-11','2027-01-18','2027-01-25']);
  A.startMonth({d:'-1'});
  assert.equal(U.startMonth,'2026-12-01');
  U.startMonth='2026-06-01';
  assert.equal(dates()[0],'2026-06-01');
  assert.equal(dates()[4],'2026-06-29');
  A.toggleStart();
  for(const date of ['2026-12-18','2026-02-30','invalid'])A.setHybridStart({date});
  S.session={link:{}};
  assert.match(p.V.workouts(),/id="hybridStart"[^>]*disabled/);
  A.setHybridStart({date:'2026-12-21'});
  assert.equal(g.start,'2026-12-14');
  assert.equal(S.cfgDirty,false);
  assert.deepEqual(p.dialogs.alerts,[]);
});

test('One Monday selection syncs the scheduled week and can be cleared for manual weeks',async()=>{
  const {send}=backend(),p=hybridPhone(send),other=phone(send);
  p.S.settings.syncUrl='mock';
  await p.sync();await other.sync();
  other.A.pickG({id:p.grp().id});
  p.S.tab='workouts';p.U.plan='setup';
  p.U.week=3;p.U.previewWeek=4;p.U.workout='old';
  p.A.toggleStart();
  p.A.setHybridStart({date:'2026-12-14'});
  for(const key of ['startMonth','week','previewWeek','workout'])assert.equal(p.U[key],null);
  assert.equal(p.S.cfgDirty,true);
  await p.sync();await other.sync();
  assert.equal(other.grp().start,'2026-12-14');
  const monday=other.datedPlan('2026-12-21');
  assert.equal(monday.week,2);
  assert.equal(monday.workout.name,'Monday — Push');
  p.A.setHybridStart({date:''});
  p.A.week({d:'1'});
  assert.equal(p.wk(),2);
  await p.sync();await other.sync();
  assert.equal(other.grp().start,'');
  assert.equal(other.wk(),2);
});

test('Hybrid PPL matches the four-day split across 12 weeks, including the leg swap and rest overrides',()=>{
  const p=hybridPhone(),g=p.grp(),days=p.gWorkouts();
  g.start='2026-03-02';
  assert.equal(days.length,5);
  assert.equal(new Set(days.flatMap(w=>w.ex)).size,24);
  assert.equal(days[0].ex[5],days[3].ex[5]);
  const date=d=>new Date(Date.parse(g.start)+d*864e5).toISOString().slice(0,10);
  for(let week=1;week<=12;week++){
    const monday=(week-1)*7;
    const {phase,choices}=p.datedPlan(date(monday));
    assert.equal(phase.phase,[6,12].includes(week)?'DELOAD':week<=2?'BASELINE':'PROGRESSION');
    assert.equal(p.effort(phase.note,'Monday'),[2.5,2.5,1.5,1.5,1.5,3.5,2,2,1.5,1.5,1.5,3.5][week-1]);
    assert.equal(p.effort(phase.note,'Tuesday'),3.5);
    assert.equal(choices.length,4);
    for(const [day,index] of [[0,0],[1,1],[2,2],[4,week<=6?3:4]]){
      const plan=p.datedPlan(date(monday+day));
      assert.equal(plan.workout.id,days[index].id);
      assert.equal(plan.ids.length,6);
    }
    for(const offset of [3,5,6])assert.equal(p.datedPlan(date(monday+offset)).rest,true);
  }
  assert.equal(p.datedPlan(date(84)).outside,true);
  p.U.date=date(3);p.saveDay({id:days[0].id});
  assert.equal(p.datedPlan(date(3)).workout.id,days[0].id);
  assert.equal(p.datedPlan(date(3)).rest,false);
  p.U.plan='setup';p.U.previewWeek=6;
  const preview=()=>p.V.workouts().split('id="hybridPreview"')[1].split('<h2>Groups')[0];
  assert.match(preview(),/Hack Squat/);assert.doesNotMatch(preview(),/Leg Press/);
  p.U.previewWeek=7;
  assert.match(preview(),/Leg Press/);assert.doesNotMatch(preview(),/Hack Squat/);
});

test('Hybrid increases apply independently only on confirmed finish and carry to the next exposure',()=>{
  const p=hybridPhone(),{S,A}=p,id=p.gWorkouts()[0].ex[5];
  S.weights.a={[id]:50};S.weights.b={[id]:70};
  S.orm.a={[id]:250};
  p.grp().program.hybrid[id].inc=2.5;
  beginHybrid(p);A.exSel({id});
  logReps(p,'a',[21,20,22]);logReps(p,'b',[20,20,19]);
  assert.equal(S.weights.a[id],50);assert.equal(S.orm.a[id],250);
  p.dialogs.accepted=false;A.finish();
  assert.equal(S.weights.a[id],50);assert.equal(S.history.length,0);
  p.dialogs.accepted=true;S.cfgDirty=false;A.finish();
  assert.equal(S.cfgDirty,true);
  assert.equal(S.weights.a[id],52.5);assert.equal(S.weights.b[id],70);
  assert.equal(S.history[0].rows.find(r=>r.person==='Example A').weight,50);
  assert.equal(S.queue.length,2);
  beginHybrid(p,3);A.exSel({id});
  assert.equal(p.rowsFor(S.exercises.find(e=>e.id===id)).rows.find(r=>r.pid==='a').actual,52.5);
  logReps(p,'a',[20,20]);
  A.finish();
  assert.equal(S.weights.a[id],52.5);
});

test('Hybrid rejects mixed and approximate loads, including a request corrected after logging',()=>{
  const p=hybridPhone(),{S,A}=p,id=p.gWorkouts()[0].ex[0];
  S.weights.a={[id]:135};S.weights.b={[id]:138};
  beginHybrid(p);
  logReps(p,'a',[10]);A.tip({pid:'a',w:140});logReps(p,'a',[10,10]);
  logReps(p,'b',[10,10,10]);
  assert.deepEqual([...S.session.sw[id].b],[140,140,140]);
  A.tip({pid:'b',w:140});A.finish();
  assert.equal(S.weights.a[id],140);assert.equal(S.weights.b[id],140);
  const log=S.queue.filter(r=>r.person==='Example A');
  assert.deepEqual(Array.from(log,r=>[r.weight,...r.sets]),[[135,10],[140,10,10]]);
  assert.equal(new Set(S.queue.map(r=>r.id)).size,3);
});

test('Hybrid deload previews and edits use session weights, then restore normal loads and presets',()=>{
  const p=hybridPhone(),{S,U,A}=p,g=p.grp(),id=p.gWorkouts()[0].ex[0],ex=S.exercises.find(e=>e.id===id);
  S.weights.a={[id]:200};S.orm.a={[id]:300};g.presets[id]=150;
  g.program.deloadPct=20;
  U.plan='setup';U.previewWeek=6;
  assert.match(p.V.workouts(),/Example A 160 lb · Example B 120 lb/);
  U.week=6;g.week=6;U.date='2026-03-02';U.plan='calendar';
  assert.match(p.V.workouts(),/3 × 6–10 · 160 lb/);
  const before=JSON.stringify(p.cfg());
  beginHybrid(p,0,6);S.cfgDirty=false;
  assert.deepEqual(Array.from(p.rowsFor(ex).rows,r=>r.actual),[160,120]);
  A.wEdit({pid:'a'});assert.equal(U.sheet.val,160);
  p.fields['#wIn'].value=155;A.wDone();
  A.tip({pid:'b',w:125});
  logReps(p,'a',[10,10,10]);logReps(p,'b',[4]);
  assert.equal(S.cfgDirty,false);
  A.finish();
  assert.equal(JSON.stringify(p.cfg()),before);
  assert.deepEqual(Array.from(S.queue,r=>r.weight),[155,125]);
  beginHybrid(p,0,7);
  assert.deepEqual(Array.from(p.rowsFor(ex).rows,r=>r.actual),[200,150]);
  A.pickG({id:S.groups[0].id}); // A different group cannot change this session's targets or presets.
  logReps(p,'b',[10,10,10]);A.finish();
  assert.equal(S.weights.b[id],155);
  assert.equal(g.presets[id],150);
});

test('Hybrid requires a plate weight, respects zero increments and does not promote cleared or unloaded sets',()=>{
  const p=hybridPhone(),{S,A}=p,[bench,incline,press,fly]=p.gWorkouts()[0].ex;
  p.grp().program.hybrid[incline].inc=0;
  S.weights.a={[incline]:100,[press]:80};
  beginHybrid(p);A.set({pid:'a',j:0});
  assert.match(p.dialogs.alerts[0],/weight/);
  assert.equal(S.session.sets[bench].a.length,0);
  A.exSel({id:incline});logReps(p,'a',[12,12,12]);
  A.exSel({id:press});logReps(p,'a',[12,12,12]);
  A.set({pid:'a',j:1});A.rClear();
  assert.equal(S.session.sw[press].a.length,2);
  assert.equal(S.session.loads[press].a.length,2);
  A.exSel({id:fly});logReps(p,'a',[15,15,15]);
  A.finish();
  assert.equal(S.weights.a[incline],100);assert.equal(S.weights.a[press],80);
  assert.equal(S.weights.a[fly],undefined);
  assert.equal(S.queue.length,3);
  assert.equal(S.queue[2].weight,0);
});

test('Hybrid sync expands the Weights grid, shares targets and merges two phones’ independent increases',async()=>{
  const {tabs,send}=backend();
  const a=hybridPhone(send),second=phone(send,{confirm:()=>true});
  const g=a.grp(),id=a.gWorkouts()[0].ex[0];
  g.program.hybrid[id].inc=10;
  a.S.weights={a:{[id]:100},b:{[id]:120}};
  a.S.settings.syncUrl='mock';
  await a.sync();await second.sync();
  assert.equal(tabs.Weights.columns,a.S.exercises.length+1);
  assert.ok(tabs.Weights.columns>26);
  for(const p of [a,second]){
    p.A.pickG({id:g.id});
    assert.equal(p.grp().program.hybrid[id].inc,10);
    p.S.settings.syncUrl='';
    beginHybrid(p);
    logReps(p,p===a?'a':'b',[10,10,10]);
    p.A.finish();
    p.S.settings.syncUrl='mock';
  }
  await a.sync();await second.sync();await a.sync();
  assert.deepEqual(JSON.parse(send().config).weights,{a:{[id]:110},b:{[id]:130}});
  assert.equal(a.S.weights.b[id],130);
  assert.equal(tabs.Log.rows.length,3);
  assert.deepEqual(tabs.Log.rows.slice(1).map(r=>r[5]),[100,120]);
  assert.equal(a.S.queue.length+second.S.queue.length,0);
});

// Match the workbook's layout without checking anybody's actual roster into the repo.
function addWeek(tabs,n=1) {
  const name='Week '+String(n).padStart(2,'0');
  const page=tabs[name]=new Sheet(name);
  const g=page.rows=Array.from({length:36},()=>Array(14).fill(''));
  g[2][2]='EXAMPLE B';g[2][6]='Example C';g[2][10]='  Example A ';
  g[3]=['Exercise','Target',...Array(3).fill(['Weight','S1','S2','S3']).flat()];
  g[4][0]='MONDAY / PUSH';g[5][0]='Barbell Bench Press';g[10][0]='Cable Crunch';
  g[25][0]='FRIDAY / LEGS';g[31][0]='Cable Crunch';
  return page;
}


async function planCrew(){
  const book=await weightCrew(),{host,ctx,tabs}=book;
  const weeks=[null], g=host.grp();
  g.start='2026-12-14';host.save(1);await host.sync();
  for(let n=1;n<=12;n++){
    const page=addWeek(tabs,n);weeks.push(page);
    const days=host.gWorkouts().filter(w=>w.weeks.includes(n));
    days.forEach((w,d)=>{
      page.rows[4+d*7][0]=w.name;
      w.ex.forEach((id,i)=>{
        const e=host.S.exercises.find(e=>e.id===id),target=g.program.hybrid[id];
        page.rows[5+d*7+i].splice(0,2,e.name,target.sets+' x '+target.reps+'-'+target.top);
      });
    });
  }
  const form=(day=1,week=2)=>{
    const data=ctx.planEditorData_(week,day);
    return {...data,rows:data.rows.map(([name,target])=>({name,target}))};
  };
  const apply=r=>ctx.applyWeekEdits(r,ctx.previewWeekEdits(r));
  return {...book,weeks,form,apply};
}

test('Sheets menu reviews a multi-row Week 02 change before saving once to all matching weeks and three phones',async()=>{
  const {host,ctx,send,ui,weeks,tabs,form,apply}=await planCrew();
  ctx.onOpen();
  assert.equal(ui.menu.name,'LiftCrew');
  ui.range=weeks[2].getRange(13,1);
  ctx[ui.menu.action]();
  assert.match(ui.html,/Preview weeks/);
  assert.match(ui.html,/Week 02 · Tuesday/);
  const old=send(), before=JSON.parse(old.config), second=phone(send),third=phone(send);
  await second.sync();await third.sync();second.S.group=third.S.group=host.S.group;
  const req=form();
  req.rows[0]={name:'Cable Front Raise',target:'2 × 8–12',equipment:'standard'};
  req.rows[1].target='4 x 10';
  const review=ctx.previewWeekEdits(req);
  assert.match(review,/Weeks 02–12/);
  assert.match(review,/first three/);
  assert.equal(send().ts,old.ts);
  assert.equal(weeks[2].rows[12][0],'DB Front Raise');
  assert.throws(()=>ctx.applyWeekEdits(req,''),/Preview/);
  assert.match(apply(req),/Plan saved/);
  assert.throws(()=>apply(req),/changed/);
  const updated=send(), after=JSON.parse(updated.config);
  assert.equal(updated.ts,old.ts+1);
  assert.deepEqual(after.weights,before.weights);assert.deepEqual(after.orm,before.orm);
  assert.deepEqual(after.workouts,before.workouts);
  assert.deepEqual(after.groups[0],before.groups[0]);
  assert.equal(tabs.Weights.rows[0].at(-1),'Cable Front Raise');
  assert.equal(tabs.Weights.getRange(2,tabs.Weights.rows[0].length).getValue(),'');
  assert.equal(tabs.Entries.rows.length,3);assert.equal(tabs.Entries.rows[1][2],'Google Sheets');
  assert.equal(tabs.Log,undefined);assert.equal(weeks[1].rows[12][0],'DB Front Raise');
  for(const sheet of weeks.slice(2)){
    assert.deepEqual(sheet.rows[12].slice(0,2),['Cable Front Raise','2 x 8-12']);
    assert.equal(sheet.rows[13][1],'4 x 10');
  }
  for(const p of [host,second,third]){
    await p.minute();
    const ex=p.S.exercises.find(e=>e.name==='Cable Front Raise');
    assert.ok(ex&&!ex.pl);
    assert.equal(p.datedPlan('2026-12-22').ids[0],ex.id);
    assert.notEqual(p.datedPlan('2026-12-15').ids[0],ex.id);
    p.U.plan='setup';p.U.previewWeek=2;
    assert.match(p.V.workouts(),/Cable Front Raise<.b> · .*2 × 8–12/);
    const s=beginHybrid(p,1,2);
    assert.equal(s.cur,ex.id);assert.equal(s.hybrid[ex.id].sets,2);assert.equal(s.hybrid[s.ex[1]].sets,4);
    assert.equal(s.hybrid[s.ex[1]].reps,10);assert.equal(s.hybrid[s.ex[1]].top,10);
  }
});

test('Future changes stop at the Friday switch per slot and keep shared exercise targets separate on deload weeks',async()=>{
  const {host,form,weeks,apply,ctx}=await planCrew();
  const req=form(3);
  req.rows[0]={name:'Belt Squat',target:'2 x 6-8',equipment:'plates'};
  req.rows[5].target='2 x 8-10';
  assert.match(ctx.previewWeekEdits(req),/stops before Week 07/);
  apply(req);await host.sync();
  assert.equal(weeks[6].rows[26][0],'Belt Squat');
  assert.equal(weeks[7].rows[26][0],'Leg Press');
  assert.equal(weeks[12].rows[31][1],'2 x 8-10');
  assert.equal(weeks[12].rows[10][1],'3 x 12-20');
  const g=host.grp(),crunch=host.gWorkouts()[0].ex[5];
  assert.equal(g.program.hybrid[crunch].sets,3);
  const s=beginHybrid(host,4,12);
  assert.equal(s.hybrid[crunch].sets,2);
  assert.ok(s.deload);assert.equal(s.k,0.9);
  assert.ok(!g.program.weeks[0].moves);
});

test('Saved day results, notes, formulas and Log-only workouts survive, even in the starting week',async()=>{
  const {host,form,weeks,apply,ctx,send,tabs}=await planCrew();
  weeks[2].rows[5][2]=100;weeks[3].notes[[10,8]]='manual note';
  weeks[4].formulas[[6,3]]='=100+5';
  send({action:'logV2',rows:[{id:'prior',workout:'Wk 5 · Monday — Push',sets:[9]}]});
  const log=JSON.stringify(tabs.Log);
  const req=form(0);assert.equal(req.completed,true);
  req.rows[0].target='2 x 6-8';
  assert.match(ctx.previewWeekEdits(req),/saved results or notes · Weeks 02–05/);
  apply(req);await host.sync();
  for(let n=1;n<=5;n++){
    assert.equal(weeks[n].rows[5][1],'3 x 6-10');
    assert.equal(host.grp().program.weeks[n-1].moves,undefined);
  }
  assert.equal(weeks[2].rows[5][2],100);assert.equal(weeks[6].rows[5][1],'2 x 6-8');
  assert.equal(JSON.stringify(tabs.Log),log);
  const s=beginHybrid(host,0,6);
  assert.equal(s.reduced[s.cur].a,90);assert.equal(s.hybrid[s.cur].sets,2);
});

test('Re-edit a changed slot with an existing lift, respecting later edits, its own weights and a custom date',async()=>{
  const {form,apply,host,weeks,x}=await planCrew();
  const g=host.grp(),w=host.gWorkouts()[1];g.schedule={'2026-12-22':{id:w.id,ex:[w.ex[1]]}};
  host.save(1);await host.sync();
  const later=form(1,8);later.rows[0].target='4 x 5';apply(later);
  const first=form();first.rows[0].name='barbell bench press';apply(first);
  const next=form(1,4);next.rows[0].target='2 x 8';apply(next);
  assert.equal(weeks[2].rows[12][0],'Barbell Bench Press');
  assert.equal(weeks[3].rows[12][1],'3 x 15-20');assert.equal(weeks[4].rows[12][1],'2 x 8');
  assert.equal(weeks[8].rows[12][0],'DB Front Raise');assert.equal(weeks[8].rows[12][1],'4 x 5');
  await host.sync();
  assert.equal(host.datedPlan('2026-12-22').ids.join(),w.ex[1]);
  assert.equal(host.datedPlan('2026-12-29').ids[0],x);
  const s=beginHybrid(host,1,4);
  assert.equal(s.cur,x);assert.equal(host.wOf('a',x),100);
  logReps(host,'a',[7,7]);await host.A.finish();
  assert.deepEqual(weeks[4].rows[12].slice(10),[100,7,7,'']);
});


test('A raw Week 02 draft needs menu approval and a bad paste, duplicate or changed future cell cannot silently spread',async()=>{
  const {send,ctx,form,weeks,apply}=await planCrew();
  const before=send();
  weeks[2].rows[12][0]='Reverse Fly';
  ctx.onEdit({range:weeks[2].getRange(13,1)});
  const req=form();
  assert.equal(req.rows[0].name,'Reverse Fly');
  assert.equal(send().ts,before.ts);
  assert.throws(()=>apply(req),/equipment/);
  req.rows[0].equipment='standard';
  for(const target of ['3 x 10-5','-3 x 12','0 x 1','1 x 0','40000 x 12','2 x 8 lb','10']){
    req.rows[2].target=target;
    assert.throws(()=>apply(req),/sets and reps/);
  }
  req.rows[2].target='2 x 10';
  for(const name of ['=30','',"+foo",'DB Curl']){
    req.rows[0].name=name;
    assert.throws(()=>apply(req),/exercise name|appear once/);
  }
  req.rows[0].name='Reverse Fly';
  weeks[4].formulas[[13,1]]='=A14';
  assert.throws(()=>apply(req),/formula/);
  delete weeks[4].formulas[[13,1]];
  weeks[4].rows[12][0]='Other';
  assert.match(ctx.previewWeekEdits(req),/before Week 04/);
  assert.equal(send().config,before.config);
  apply(req);
  assert.equal(weeks[3].rows[12][0],'Reverse Fly');
  assert.equal(weeks[4].rows[12][0],'Other');
  assert.equal(weeks[5].rows[12][0],'DB Front Raise');
  assert.equal(weeks[12].rows[14][1],'2 x 10');
});

test('Recheck the preview under lock when phone results, setup or a protected sheet change',async()=>{
  const {ctx,send,form,weeks,host,x}=await planCrew(), req=form();
  req.rows[1].target='2 x 12';
  const preview=ctx.previewWeekEdits(req);
  weeks[3].rows[13][2]=65;
  assert.throws(()=>ctx.applyWeekEdits(req,preview),/affected weeks/);
  weeks[3].rows[13][2]='';weeks[8].readOnly=true;
  assert.throws(()=>ctx.applyWeekEdits(req,preview),/editing access/);
  weeks[8].readOnly=false;
  host.S.weights.a[x]=110;host.save(1);await host.sync();
  assert.throws(()=>ctx.applyWeekEdits(req,preview),/plan or sheet changed/);
  assert.equal(JSON.parse(send().config).weights.a[x],110);
  assert.equal(weeks[2].rows[13][1],'3 x 12-15');
});

test('A failed write restores the original labels, Weights headers and crew revision',async()=>{
  const {send,form,weeks,apply,grid}=await planCrew(), req=form(0);
  const before=send(),names=grid.rows[0].slice();
  req.rows[0]={name:'Practice Lift',equipment:'bar',target:'4 x 6-9'};
  const range=weeks[7].getRange.bind(weeks[7]);
  weeks[7].getRange=(...args)=>{
    const area=range(...args);
    if(args[0]===6)area.setValues=()=>{throw Error('write failed')};
    return area;
  };
  assert.throws(()=>apply(req),/write failed/);
  assert.equal(send().ts,before.ts);
  assert.equal(send().config,before.config);
  assert.deepEqual(grid.rows[0].filter(Boolean),names);
  for(const page of weeks.slice(1))assert.equal(page.rows[5][0],'Barbell Bench Press');
});

test('A new spreadsheet exercise uses fresh working weights, follows a linked set count and blocks changes until closed',async()=>{
  const {host,send,form,weeks,apply,ctx,grid}=await planCrew(), req=form();
  req.rows[0]={name:'Strict Press',target:'2 x 6-10',equipment:'bar'};
  apply(req);
  const col=grid.rows[0].indexOf('Strict Press')+1;
  grid.getRange(2,col,2,1).setValues([[75],[65]]);
  await host.sync();
  const p=phone(send,{confirm:()=>true,alert:assert.fail});
  await p.sync();
  const s=beginHybrid(host,1,2);
  assert.equal(host.S.exercises.find(e=>e.id===s.cur).bar,45);
  await host.A.startBar();
  assert.ok(host.S.session.link?.host);
  assert.throws(()=>ctx.planEditorData_(3,1),/Finish the linked workout/);
  p.fields['#barJoin'].value=host.S.session.link.codes[1];await p.A.joinBar();
  assert.equal(p.S.session.cur,s.cur);assert.equal(p.S.session.hybrid[s.cur].sets,2);
  assert.equal(p.S.session.link.weights[s.cur].b,65);
  for(let j=0;j<2;j++){
    await linkedReps(host,'a',j,10);await p.barRequest();
    await linkedReps(p,'b',j,9);await host.barRequest();
  }
  await host.A.finish();
  assert.deepEqual(weeks[2].rows[12].slice(10),[75,10,10,'']);
  assert.equal(host.S.weights.a[s.cur],80);
  assert.equal(grid.getRange(2,col).getValue(),80);
  assert.ok(form(1,3));
});

test('A single-phone session keeps its original targets and the phone uses the new plan after Finish',async()=>{
  const {host,form,apply,weeks}=await planCrew(),req=form();
  const s=beginHybrid(host,1,2);
  req.rows[0].target='2 x 5';
  apply(req);await host.sync();
  assert.equal(s.hybrid[s.cur].sets,3);
  assert.match(host.U.sync,/until the workout ends/);
  await host.A.finish();
  const next=beginHybrid(host,1,3);
  assert.equal(next.hybrid[next.cur].sets,2);
  assert.equal(weeks[1].rows[12][1],'3 x 15-20');
});

test('No plan update leaks through the web app, an old config writer or a conflicting Weights expansion',async()=>{
  const {send,form,apply,ctx,weeks,grid}=await planCrew(), request=form(2,12);
  request.rows[0]={name:'New Exercise',equipment:'body',target:'3 x 12'};
  const first=send(), col=grid.rows[0].length+1;
  grid.insertColumnsAfter(grid.getMaxColumns(),1);
  const adjacent=grid.getRange(1,col);
  adjacent.setValues([['Personal notes']]);
  assert.throws(()=>apply(request),/extra cells/);
  assert.equal(send().ts,first.ts);assert.equal(adjacent.getValue(),'Personal notes');
  adjacent.setValues([['']]);
  assert.equal(send({action:'applyWeekEdits',request}).ok,false);
  const formula=grid.formulas;
  formula[[2,2]]='=1';
  assert.throws(()=>apply(request),/formula/);
  delete formula[[2,2]];
  const preview=ctx.previewWeekEdits(request);
  assert.match(preview,/Week 12/);assert.match(preview,/reps only/);
  ctx.applyWeekEdits(request,preview);
  const saved=send();
  assert.equal(saved.weekPlan,1);
  assert.equal(send({action:'configV2',config:JSON.parse(first.config),baseTs:saved.ts}).ok,false);
  assert.equal(send().config,saved.config);
  assert.equal(weeks[12].rows[19][0],'New Exercise');
  weeks[12].rows[19][3]=7;
  const retry=form(2,12);retry.rows[0].target='3 x 14';
  assert.throws(()=>apply(retry),/No eligible weeks/);
});

test('The editor escapes sheet text and declines selections outside a weekly workout',async()=>{
  const {ui,ctx,grid,weeks,notices}=await planCrew();
  ui.range=grid.getRange(3,3);
  ctx.editFutureWeeks();
  assert.match(notices[0],/Select a workout/);
  weeks[2].rows[12][0]='</script><em>example</em>';
  ui.range=weeks[2].getRange(13,1);
  ctx.editFutureWeeks();
  assert.doesNotMatch(ui.html,/<em>example/);
  assert.equal(ui.html.split('</script>').length,2);
});

test('Hybrid Finish puts actual loads under the right name and keeps next weights separate',async()=>{
  const {send,tabs}=backend(),p=hybridPhone(send),page=addWeek(tabs,7);
  const id=p.gWorkouts()[0].ex[0];
  p.S.weights={a:{[id]:135},b:{[id]:105}};
  beginHybrid(p,0,7);logReps(p,'a',[10,10,10]);logReps(p,'b',[9,8,7]);
  p.U.week=9;
  p.A.finish();
  const retry=JSON.parse(JSON.stringify(p.S.queue));
  p.S.settings.syncUrl='mock';await p.sync();
  assert.equal(p.S.weekNotice,undefined);
  assert.deepEqual(page.rows[5].slice(2),[105,9,8,7,'','','','',135,10,10,10]);
  assert.equal(tabs.Weights.rows[1][tabs.Weights.rows[0].indexOf('Barbell Bench Press')],140);
  assert.equal(send({action:'logV2',rows:retry}).weekNotice,'');
  assert.equal(tabs.Log.rows.length,3);
  assert.equal(tabs['Week 09'],undefined);
});

test('Weekly results distinguish the same exercise on two days, exact retries, mixed loads and manual overrides',()=>{
  const {send,tabs}=backend(),page=addWeek(tabs);
  function row(session,day='Monday',weight=60,sets=[12]){
    return {id:session+'-id-a',date:'2026-01-05',person:'Example A',workout:'Practice',exercise:'Cable Crunch',
      weight,sets,unit:'lb',hybrid:{week:1,day,session}};
  }
  const log=(...rows)=>send({action:'logV2',rows});
  const a=row('first'),b={...a,id:a.id+'-2',weight:65,sets:[11,10]};
  assert.equal(log(a,b,row('legs','Friday',70,[8,7,6])).weekNotice,'');
  assert.deepEqual(page.rows[10].slice(10),['60 / 65',12,11,10]);
  assert.deepEqual(page.rows[31].slice(10),[70,8,7,6]);
  const next=row('second','Monday',75,[12,12,12,11]);
  assert.match(log(next).weekNotice,/three sets/);
  assert.equal(tabs.Log.rows[4][11],11);
  log(a,b);
  assert.deepEqual(page.rows[10].slice(10),[75,12,12,12]);
  page.rows[10][11]=3;
  assert.match(log(row('third')).weekNotice,/existing/);
  assert.equal(page.rows[10][11],3);
  page.formulas['32,4']='=IF(1,"","")';
  assert.match(log({...row('fourth','Friday'),person:'Example B'}).weekNotice,/existing/);
  assert.equal(page.rows[31][2],'');
  assert.match(log({...row('more'),person:'Nobody'}).weekNotice,/names/);
  const old=row('legacy');delete old.hybrid;
  assert.ok(log(old).ok);
  assert.equal(tabs.Log.rows.length,9);
  assert.deepEqual(Object.keys(tabs).sort(),['Log','Week 01']);
});

test('This phone remembers the lifter ID locally across reload, rename and sync without picking a replacement',async()=>{
  const {send}=backend(),stored={},owner=hybridPhone(send);
  owner.S.settings.syncUrl='mock';await owner.sync();
  const device=()=>phone(send,{stored,confirm:()=>true,alert:()=>{}});
  const p=device();await p.sync();
  const before=send();
  p.A.phoneLifter({id:'b'});
  assert.equal(p.S.cfgDirty,false);
  assert.equal(JSON.parse(stored.value).phoneLifter,'b');
  assert.equal(p.cfg().phoneLifter,undefined);
  await p.sync();
  assert.deepEqual(send(),before);
  const restored=device();
  assert.equal(restored.S.phoneLifter,'b');
  owner.S.people.reverse();
  owner.S.people[0].name='New <name>';
  owner.save(1);await owner.sync();await restored.sync();
  assert.match(restored.V.settings(),/New &lt;name&gt;/);
  assert.equal(owner.S.phoneLifter,undefined);
  const g=owner.grp();
  owner.A.delP({id:'b'});
  owner.S.people.push({id:'c',name:'New <name>'});g.people.push('c');
  owner.save(1);await owner.sync();await restored.sync();
  assert.equal(restored.S.phoneLifter,'b');
  assert.match(restored.V.settings(),/missing/);
  assert.match(restored.vStart(),/data-act="start" disabled/);
  restored.A.phoneLifter({id:'missing'});
  assert.equal(restored.S.phoneLifter,'b');
  restored.A.phoneLifter({id:'c'});
  assert.equal(restored.S.phoneLifter,'c');
});

test('Personal field guards reject edits even if a change event reaches the app',()=>{
  const {A,S,document,cfg,gWorkouts}=hybridPhone(),id=gWorkouts()[0].ex[0];
  A.phoneLifter({id:'b'});
  const change=(bind,value)=>document.change({target:{dataset:{bind},value}});
  const before=JSON.stringify(cfg());
  S.cfgDirty=false;
  change('people.0.name','Someone else');
  change('people.0.model','female');
  change('weights.a.'+id,'130');
  change('orm.a.'+id,'175');
  assert.equal(JSON.stringify(cfg()),before);
  assert.equal(S.cfgDirty,false);
  change('people.1.model','female');
  change('weights.b.'+id,'115');
  assert.equal(S.people[1].model,'female');
  assert.equal(S.weights.b[id],'115');
  assert.equal(S.cfgDirty,true);
});

test('A personal phone protects the roster, solo sets and working weights until a confirmed change',async()=>{
  const p=hybridPhone(),{A,S,U,dialogs}=p;
  const id=p.gWorkouts()[0].ex[0];
  S.weights={a:{[id]:135},b:{[id]:105}};
  A.phoneLifter({id:'a'});
  dialogs.accepted=false;
  A.phoneLifter({id:'b'});A.phoneLifter({id:''});
  assert.equal(S.phoneLifter,'a');
  dialogs.accepted=true;
  A.delP({id:'b'});A.togGP({g:p.grp().id,id:'b'});
  assert.equal(p.gPeople().length,2);
  assert.match(p.V.people(),/View only/);
  assert.doesNotMatch(p.V.people(),/data-act="delP"/);
  U.conflict=1;
  assert.doesNotMatch(p.conflictCard(),/data-source="phone"/);
  U.conflict=null;
  S.tab='today';U.workout=p.gWorkouts()[0].id;p.vStart();
  assert.deepEqual(Array.from(U.present),['a']);
  A.start();A.phoneLifter({id:''});
  assert.equal(S.phoneLifter,'a');
  A.set({pid:'b',j:0});A.wEdit({pid:'b'});A.tip({pid:'b',w:200});
  assert.ok(!U.sheet&&!U.reps&&!S.session.sets[id].b);
  assert.equal(S.weights.b[id],105);
  logReps(p,'a',[8]);
  await A.finish();
  assert.deepEqual(Array.from(S.queue,r=>r.person),['Example A']);
  A.phoneLifter({id:''});
  assert.equal(S.phoneLifter,undefined);
  assert.match(p.V.people(),/id="newP"/);
});

async function linkedCrew(week=7,weights=[140,110,120],personal=false,history=[],oldHost=false){
  const {send,tabs}=backend(),alerts=[],people=['a','b','c'];
  const page=addWeek(tabs,week),network={offline:false};
  const device=()=>phone(data=>{
    if(network.offline)throw Error('offline');
    if(oldHost&&data?.op==='start')delete data.setControls;
    return send(data);
  },{confirm:()=>true,alert:m=>alerts.push(m)});
  const a=device(),b=device(),c=device();
  a.S.history=history;
  a.S.people=people.map(id=>({id,name:'Example '+id.toUpperCase()}));
  a.A.hybrid();
  const id=a.gWorkouts()[0].ex[0];
  if(weights)a.S.weights=Object.fromEntries(people.map((p,i)=>[p,{[id]:weights[i]}]));
  a.save(1);await a.sync();
  if(personal)a.A.phoneLifter({id:'a'});
  a.U.week=week;a.U.workout=a.gWorkouts()[0].id;a.U.present=people;
  a.A.start();
  await a.A.startBar();
  assert.ok(a.S.session.link?.host,alerts.join());
  for (const [i,p] of [b,c].entries()){
    await p.sync();
    if(personal)p.A.phoneLifter({id:people[i+1]});
    p.fields['#barJoin'].value=a.S.session.link.codes[i+1].toLowerCase();
    await p.A.joinBar();
    assert.equal(p.S.session?.link?.me,people[i+1],alerts.join());
    assert.equal(p.S.session.link.codes,undefined);
    assert.equal(p.S.session.week,week);
  }
  return {a,b,c,id,tabs,page,send,alerts,network};
}
async function linkedReps(p,pid,j,n){
  p.A.set({pid,j});
  assert.equal(p.U.reps?.pid,pid);
  p.fields['#rIn'].value=n;
  assert.ok(await p.A.rDone(),p.U.barError);
}
async function linkedWeight(p,pid,n){
  p.A.wEdit({pid});
  p.fields['#wIn'].value=String(n);
  assert.ok(await p.A.wDone(),p.U.barError);
}

function skip(p,pid,scope='set'){
  p.A.skipMenu({pid});
  assert.equal(p.U.skip?.pid,pid);
  return p.A.skip({scope});
}

test('An older rotation still accepts reps and working weights, with skips disabled until the next upgraded host',async()=>{
  const {a,b,send,id}=await linkedCrew(1,undefined,true,[],true);
  assert.match(b.vSession(),/Update the sheet’s Apps Script/);
  assert.doesNotMatch(b.vSession(),/data-act="skipMenu"/);
  b.A.skipMenu({pid:'b'});assert.equal(b.U.skip,undefined);
  const request={action:'sharedBar',op:'skip',key:b.S.session.link.key,pid:'b',exercise:id,index:0,scope:'set',revision:1};
  assert.equal(send(request).ok,false);
  await linkedWeight(a,'a',155);
  await linkedReps(a,'a',0,8);
  assert.equal(a.S.session.sw[id].a[0],155);
});

test('The phone holds rows with gaps until the sheet supports original set positions',async()=>{
  const {send,tabs}=backend(),page=addWeek(tabs,2);
  let updated=false;
  const p=hybridPhone(data=>{
    const response=send(data);
    if(!updated&&!data)delete response.setControls;
    return response;
  });
  const {S,A}=p,s=beginHybrid(p,0,2),id=s.cur;
  S.weights.a={[id]:135};S.weights.b={[id]:115};
  logReps(p,'a',[10]);skip(p,'a');logReps(p,'a',[7]);
  logReps(p,'b',[8]);skip(p,'b','exercise');
  await A.finish();S.settings.syncUrl='mock';await p.sync();
  assert.match(p.U.sync,/Update the Apps Script/);
  assert.equal(S.queue.length,1);
  assert.deepEqual(Array.from(S.queue[0].slots),[0,2]);
  assert.deepEqual(page.rows[5].slice(2,6),[115,8,'','']);
  assert.deepEqual(page.rows[5].slice(10),['','','','']);
  updated=true;await p.sync();
  assert.equal(S.queue.length,0);
  assert.deepEqual(page.rows[5].slice(10),[135,10,'',7]);
  assert.equal(tabs.Log.rows.length,3);
});

test('A guest who skips the rest and leaves keeps only their confirmed lifts and never uploads a second log',async()=>{
  const {a,c,id,tabs}=await linkedCrew(1,undefined,true);
  c.S.history=[{date:c.S.session.date,rows:[{pid:'c',exerciseId:id,weight:100,unit:'lb',sets:[7]}]}];
  await linkedReps(a,'a',0,9);await c.barRequest();
  await linkedReps(c,'c',0,8);await skip(c,'c','workout');
  await c.A.finish();
  assert.equal(c.S.session,null);
  assert.equal(c.S.queue.length,0);
  assert.equal(c.S.history.length,1);
  assert.equal(c.S.lastLinked[id].a,undefined);
  assert.deepEqual(Array.from(c.S.lastLinked[id].c.sets[0]),[120,8]);
  await a.barRequest();await a.A.finish();
  assert.equal(tabs.Log.rows.length,3);
  c.U.present=['c'];c.U.workout=c.gWorkouts()[0].id;c.A.start();
  assert.match(c.vSession(),/Last time<\/b> 120 lb × 8/);
});

test('A corrected set and a skipped slot keep the actual order, working weight and week columns',async()=>{
  const {send,tabs}=backend(),p=hybridPhone(send),page=addWeek(tabs,2);
  const {S,A,fields}=p,s=beginHybrid(p,0,2),id=s.cur;
  S.weights.a={[id]:135};
  logReps(p,'a',[10]);
  skip(p,'a');
  A.wEdit({pid:'a'});fields['#wIn'].value='145';A.wDone();
  logReps(p,'a',[10]);
  A.set({pid:'a',j:0});fields['#rIn'].value='8';fields['#setWeight'].value='125';
  A.rAdj({d:1});assert.equal(p.U.reps.weight,'125');
  fields['#rIn'].value='9';A.rDone();
  assert.deepEqual(Array.from(s.sw[id].a),[125,null,145]);
  assert.deepEqual(Array.from(s.sets[id].a),[9,null,10]);
  assert.match(p.vSession(),/125 lb × 9 · Skipped · 145 lb × 10/);
  await A.finish();
  assert.equal(S.weights.a[id],145);
  assert.equal(S.queue.length,2);
  const retry=JSON.parse(JSON.stringify(S.queue));
  S.settings.syncUrl='mock';await p.sync();
  assert.deepEqual(page.rows[5].slice(10),['125 / 145',9,'',10]);
  assert.deepEqual(tabs.Log.rows[1].slice(7,11),[9,9,'','']);
  assert.deepEqual(tabs.Log.rows[2].slice(7,11),[10,'','',10]);
  send({action:'logV2',rows:retry});
  assert.equal(tabs.Log.rows.length,3);
  S.people[0].name='Renamed';
  beginHybrid(p,0,3);
  assert.match(p.vSession(),/Last time<\/b> 125 lb × 9 · 145 lb × 10/);
});

test('Skipped turns are reversible, distinct from zero reps and never earn increases',async()=>{
  const p=hybridPhone(),{A,S,dialogs}=p,s=beginHybrid(p),id=s.cur;
  S.weights.a={[id]:135};S.weights.b={[id]:105};
  logReps(p,'a',[10]);skip(p,'a');logReps(p,'a',[10]);
  skip(p,'b','exercise');
  assert.deepEqual(Array.from(s.sets[id].b),[null,null,null]);
  A.set({pid:'b',j:0});
  assert.equal(s.sets[id].b.length,0);
  logReps(p,'b',[0]);
  dialogs.accepted=false;skip(p,'b','workout');
  assert.equal(s.sets[id].b.length,1);
  dialogs.accepted=true;await A.skip({scope:'workout'});
  assert.deepEqual(Array.from(s.sets[id].b),[0,null,null]);
  for(const next of s.ex.slice(1))assert.deepEqual(Array.from(s.sets[next].b),[null,null,null]);
  await A.finish();
  assert.equal(S.weights.a[id],135);
  assert.equal(S.queue.length,2);
  assert.deepEqual(Array.from(S.queue[0].sets),[10,10]);
  assert.deepEqual(Array.from(S.queue[1].sets),[0]);
});

test('Linked lifters can leave before setting a weight without holding up this or later exercises',async()=>{
  const {a,b,c,id,send,tabs,page}=await linkedCrew(1,null,true);
  const handoff=a.S.session.link;
  assert.equal(handoff.setControls,true);
  a.A.skipMenu({pid:'b'});assert.ok(!a.U.skip);
  const other={action:'sharedBar',key:c.S.session.link.key,op:'skip',exercise:id,pid:'b',scope:'workout',index:0,revision:1};
  assert.equal(send(other).ok,false);
  assert.ok(await skip(c,'c','workout'));
  await a.barRequest();await b.barRequest();
  assert.equal(send({...other,key:b.S.session.link.key}).updated,false);
  await linkedWeight(a,'a',135);
  await linkedWeight(b,'b',95);
  await a.barRequest();
  await linkedReps(a,'a',0,10);
  await b.barRequest();await linkedReps(b,'b',0,9);
  await a.barRequest();
  const next=a.S.session.ex[1];
  await a.A.exSel({id:next});
  assert.deepEqual(Array.from(a.S.session.sets[next].c),[null,null,null]);
  await a.A.finish();
  assert.equal(tabs.Log.rows.length,3);
  assert.deepEqual(page.rows[5].slice(6,10),['','','','']);
  assert.equal(tabs.Log.rows.some(r=>r[3]==='Example C'),false);
});

test('A skipped turn keeps the last real stack, permits a correction and shares prior results without duplicate logs',async()=>{
  const past=[{date:'2026-01-01',rows:[{person:'Example B',exercise:'Barbell Bench Press',weight:100,unit:'lb',sets:[8,9]},
    {person:'Example A',exercise:'Cable Fly',weight:20,unit:'lb',sets:[15]}]}];
  const {a,b,c,id,tabs,send}=await linkedCrew(1,[185,135,155],true,past);
  assert.match(b.vSession(),/Last time<\/b> 100 lb × 8 · 100 lb × 9/);
  assert.doesNotMatch(b.vSession(),/20 lb × 15/);
  await linkedReps(a,'a',0,10);
  await c.barRequest();await skip(c,'c');
  await b.barRequest();
  assert.deepEqual(Array.from(b.S.session.lastBar[id]),[45,10,10,5]);
  assert.ok(b.vSession().includes('Pull 5 + 10 ×2 per side'));
  await linkedReps(b,'b',0,7);
  await linkedWeight(b,'b',145);
  b.A.set({pid:'b',j:0});b.fields['#setWeight'].value='125';b.fields['#rIn'].value='8';
  assert.ok(await b.A.rDone());
  await a.barRequest();
  assert.equal(a.S.session.sw[id].b[0],125);
  assert.equal(a.S.session.sets[id].b[0],8);
  assert.equal(a.S.session.link.weights[id].b,145);
  await a.A.finish();await b.barRequest();
  assert.equal(b.S.history.length+b.S.queue.length,0);
  assert.equal(b.S.lastLinked[id].b.sets[0][0],125);
  assert.equal(tabs.Log.rows.length,3);
  assert.equal(JSON.parse(send().config).weights.b[id],145);
  assert.equal(JSON.parse(send().config).lastLinked,undefined);
});

test('Undoing a linked skip restores the lifter, and stale skips cannot consume the next set',async()=>{
  const {a,b,c,id,send}=await linkedCrew(1,undefined,true);
  await skip(a,'a','exercise');
  await a.A.set({pid:'a',j:0});
  assert.equal(a.S.session.sets[id].a.length,0);
  await linkedReps(a,'a',0,10);
  assert.equal(await skip(b,'b'),false);
  assert.equal(b.S.session.sets[id].b.length,0);
  assert.match(b.U.barError,/another phone/);
  await c.barRequest();await skip(c,'c','exercise');
  await b.barRequest();await linkedReps(b,'b',0,10);
  const current=send({action:'sharedBar',op:'read',key:a.S.session.link.key});
  assert.equal(current.board.moves[0].sets[2][0][0],null);
});

test('Three linked phones rotate heaviest first, host finishes once and each lifter progresses independently',async()=>{
  const {a,b,c,id,send,tabs,page,alerts}=await linkedCrew(7,undefined,true);
  const host=a.S.session.link;
  for(const secret of [host.key,...host.codes])assert.ok(!send().config.includes(secret));
  assert.deepEqual(Array.from(a.rowsFor(a.S.exercises.find(x=>x.id===id)).rows,r=>r.pid),['a','c','b']);
  assert.match(c.vSession(),/Load 25 \+ 5 \+ 2.5 \+ 5 \+ 10 per side/);
  for(let j=0;j<3;j++){
    for(const [pid,p,n] of [['a',a,10],['c',c,8],['b',b,10]]){
      await p.barRequest();
      await linkedReps(p,pid,j,n);
    }
  }
  // A guest's last set arrived before the host pressed Finish. Require review first.
  await a.A.finish();
  assert.ok(a.S.session);assert.match(a.U.barError,/another phone/);
  assert.equal(tabs.Log,undefined);
  await a.A.finish();
  assert.equal(a.S.session,null);
  assert.equal(a.S.history.length,1);
  assert.equal(a.S.queue.length,0);
  assert.deepEqual(alerts,[]);
  assert.equal(tabs.Log.rows.length,4);
  assert.deepEqual(page.rows[5].slice(2),[110,10,10,10,120,8,8,8,140,10,10,10]);
  const next=JSON.parse(send().config).weights;
  assert.deepEqual([next.a[id],next.b[id],next.c[id]],[145,115,120]);
  for(const p of [b,c]){
    await p.barRequest();
    assert.equal(p.S.session,null);
    assert.equal(p.S.history.length+p.S.queue.length,0);
  }
  assert.equal(tabs.Log.rows.length,4);
});

test('A named phone rejects the wrong code and the host can only change their own entries',async()=>{
  const {a,b,c,id,send}=await linkedCrew(1,undefined,true),alerts=[];
  const other=phone(send,{confirm:()=>true,alert:m=>alerts.push(m)});
  await other.sync();other.A.phoneLifter({id:'b'});
  const group=other.S.group;
  other.fields['#barJoin'].value=a.S.session.link.codes[2];
  await other.A.joinBar();
  assert.match(alerts.pop(),/another lifter/);
  assert.equal(other.S.session,null);
  assert.equal(other.S.group,group);
  assert.equal(other.S.phoneLifter,'b');
  for(const [p,pid] of [[a,'c'],[b,'a'],[c,'b']]){
    p.A.wEdit({pid});p.A.set({pid,j:0});
    assert.ok(!p.U.sheet&&!p.U.reps);
    assert.equal(await p.barRequest({op:'weight',pid,exercise:id,weight:200}),false);
    p.A.phoneLifter({id:pid});
    assert.notEqual(p.S.phoneLifter,pid);
  }
  await linkedReps(a,'a',0,9);
  await c.barRequest();await linkedReps(c,'c',0,8);
  await a.barRequest();
  a.A.set({pid:'c',j:0});assert.ok(!a.U.reps);
  a.U.reps={pid:'c',j:0};a.A.rClear();a.A.rDone();
  assert.equal(a.S.session.sets[id].c[0],8);
  a.U.reps=null;
  await a.A.exSel({id:a.S.session.ex[1]});
  assert.equal(a.S.session.cur,a.S.session.ex[1]);
});

test('One phone requires confirmation and only allows crew logging until Finish',async()=>{
  const p=hybridPhone(),{A,S,U,dialogs}=p;
  S.settings.syncUrl='mock';await p.sync();
  A.phoneLifter({id:'b'});
  const s=beginHybrid(p);
  A.wEdit({pid:'a'});assert.ok(!U.sheet);
  dialogs.accepted=false;
  await A.soloBar();
  A.wEdit({pid:'a'});assert.ok(!U.sheet);
  dialogs.accepted=true;
  await A.soloBar();
  assert.equal(s.onePhone,true);
  A.wEdit({pid:'a'});p.fields['#wIn'].value='135';A.wDone();
  logReps(p,'a',[8]);
  await A.finish();
  assert.equal(S.phoneLifter,'b');
  assert.equal(S.session,null);
  beginHybrid(p);A.wEdit({pid:'a'});assert.ok(!U.sheet);
});

test('A shared rotation protects seats, rejects out-of-turn and stale submissions, and allows corrections',async()=>{
  const {a,b,c,id,send}=await linkedCrew();
  const submit=extra=>send({action:'sharedBar',key:c.S.session.link.key,op:'reps',revision:1,
    pid:'c',exercise:id,index:0,stack:[25,5,2.5,5],actual:120,reps:8,...extra});
  assert.equal(submit({key:'000000000000'}).ok,false);
  assert.equal(submit({pid:'a'}).ok,false);
  assert.equal(submit({op:'close'}).ok,false);
  assert.equal(submit({op:'select'}).ok,false);
  assert.equal(submit({op:'weight',pid:'b',weight:105}).ok,false);
  assert.match(submit().error,/turn/);
  c.A.wEdit({pid:'a'});assert.ok(!c.U.sheet);
  await linkedReps(a,'a',0,10);
  const retry=submit();
  assert.equal(retry.updated,false);assert.equal(retry.codes,undefined);
  assert.equal(retry.board.moves[0].sets[2].length,0);
  await c.barRequest();
  await linkedReps(c,'c',0,8);
  const stale=submit({revision:2});
  assert.equal(stale.updated,false);
  assert.equal(stale.board.moves[0].sets[2].length,1);
  await linkedReps(c,'c',0,9);
  c.A.set({pid:'c',j:0});await c.A.rClear();
  await a.barRequest();
  assert.equal(a.S.session.sets[id].c.length,0);
  const second=a.S.session.ex[1];
  await a.A.exSel({id:second});
  await b.barRequest();
  assert.equal(b.S.session.cur,second);
});

test('Day one accepts each starting weight on its own phone and preserves logged loads through offline Finish',async()=>{
  const {a,b,c,id,send,tabs,page,network,alerts}=await linkedCrew(1,null,true);
  await linkedWeight(a,'a',135);
  a.A.set({pid:'a',j:0});assert.match(alerts.pop(),/weight/);
  // Both guests still have the original blank board.
  await Promise.all([linkedWeight(b,'b',95),linkedWeight(c,'c',115)]);
  const stale=send({action:'sharedBar',op:'weight',key:b.S.session.link.key,exercise:id,
    revision:1,pid:'b',initial:true,weight:90});
  assert.equal(stale.updated,false);
  assert.equal(stale.board.moves[0].weights[1],95);
  await a.barRequest();
  await linkedReps(a,'a',0,9);
  await c.barRequest();await linkedReps(c,'c',0,8);
  await a.barRequest();await linkedWeight(a,'a',140);
  network.offline=true;
  await a.A.finish();
  assert.ok(a.S.session.link);assert.match(a.U.barError,/offline/);
  await a.A.soloBar();
  assert.ok(!a.S.session.link&&a.S.retireBar);
  assert.equal(a.S.session.onePhone,true);
  a.A.wEdit({pid:'c'});assert.equal(a.U.sheet.pid,'c');a.A.wClose();
  await a.A.finish();
  assert.equal(a.S.phoneLifter,'a');
  assert.equal(a.S.queue.length,2);
  assert.equal(tabs.Log,undefined);
  network.offline=false;
  await a.sync();await a.sync();
  assert.equal(a.S.retireBar,undefined);
  assert.equal(a.S.queue.length,0);
  assert.equal(tabs.Log.rows.length,3);
  assert.equal(page.rows[5][10],135);
  assert.equal(page.rows[5][6],115);
  const weights=JSON.parse(send().config).weights;
  assert.deepEqual([weights.a[id],weights.b[id],weights.c[id]],[140,95,115]);
  await c.barRequest();
  assert.equal(c.S.session,null);
});

test('Linked deload changes do not overwrite normal weights',async()=>{
  const {a,b,id,send}=await linkedCrew(6,[150,100,125]);
  await linkedWeight(b,'b',85);
  await a.barRequest();
  await linkedReps(a,'a',0,9);
  await a.A.finish();
  assert.equal(a.S.history[0].rows[0].weight,135);
  assert.equal(JSON.parse(send().config).weights.b[id],100);
});

test('A full three-lifter workout fits in one shared rotation and records all six exercises',async()=>{
  const {a,b,c,tabs,page,send}=await linkedCrew(1);
  const moves=a.S.session.ex;
  assert.equal(moves.length,6);
  const devices={a,b,c};
  for(const [i,id] of moves.entries()){
    await a.barRequest();
    if(i)await a.A.exSel({id});
    const ex=a.S.exercises.find(x=>x.id===id);
    page.rows[5+i][0]=ex.name;
    if(i){
      for(const [pid,p] of Object.entries(devices)){
        await p.barRequest();
        await linkedWeight(p,pid,{a:135,b:95,c:115}[pid]);
      }
    }
    for(let j=0;j<3;j++)for(const pid of ['a','c','b']){
      const p=devices[pid];
      await p.barRequest();
      await linkedReps(p,pid,j,8);
    }
  }
  const firstKey=a.S.session.link.key;
  await a.barRequest();await a.A.finish();
  assert.equal(a.S.history[0].rows.length,18);
  assert.equal(tabs.Log.rows.length,19);
  assert.equal(a.S.weekNotice,undefined);
  assert.deepEqual(page.rows[10].slice(2),[95,8,8,8,115,8,8,8,135,8,8,8]);
  a.S.tab='today';a.A.start();await a.A.startBar();
  assert.ok(a.S.session.link?.host);
  send({action:'sharedBar',op:'retire',key:firstKey});
  const current=send({action:'sharedBar',op:'read',key:a.S.session.link.key});
  assert.equal(current.board.closed,false);
  assert.equal(send({action:'sharedBar',op:'read',key:firstKey}).ok,false);
});

test('One phone records the actual entry times and installation for several lifters, including corrections and retries',async()=>{
  const {send,tabs}=backend();
  addWeek(tabs);
  let fail=true;
  const p=hybridPhone(data=>{
    const reply=send(data);
    if(data?.entries&&fail){fail=false;throw Error('offline')}
    return reply;
  });
  const {S,A}=p,s=beginHybrid(p);
  A.wEdit({pid:'a'});p.fields['#wIn'].value='135';A.wDone();
  logReps(p,'a',[7]);skip(p,'b','exercise');
  const events=JSON.parse(JSON.stringify(s.entries));
  assert.deepEqual(events.map(e=>e.action),['weight','reps','correct','skip exercise']);
  assert.ok(events.every(e=>e.phone===S.phoneID&&new Date(e.at).toISOString()===e.at));
  assert.equal(events[3].person,'Example B');
  assert.equal(p.cfg().phoneID,undefined);
  await A.finish();
  S.settings.syncUrl='mock';await p.sync();
  assert.equal(S.entryQueue.length,4);
  await p.sync();assert.equal(S.entryQueue.length,0);
  assert.equal(tabs.Entries.rows.length,5);
  assert.equal(tabs.Log.rows.length,2);
  assert.deepEqual(tabs.Entries.rows[3].slice(1),[events[2].at,S.phoneID,s.date,s.name,'Example A','Barbell Bench Press','correct',1,135,'lb',7,events[2].local]);
});

test('A weekly retry repairs a prior Log-only deployment without appending or overwriting edited cells',async()=>{
  const {tabs,send}=backend(),page=addWeek(tabs,1);
  let updated=false;
  const p=hybridPhone(data=>{
    if(!updated&&data?.action==='logV2')return send({action:'log',rows:data.rows.map(({hybrid,...r})=>r)});
    const reply=send(data);if(!updated)delete reply.workoutTools;return reply;
  });
  const s=beginHybrid(p);
  p.S.weights.a={[s.cur]:135};logReps(p,'a',[8,9]);
  await p.A.finish();p.S.settings.syncUrl='mock';await p.sync();
  assert.match(p.S.weekNotice,/Update the Apps Script/);
  assert.equal(p.S.queue.length,0);
  assert.equal(p.S.entryQueue.length,4);
  updated=true;await p.sync();
  assert.equal(p.S.entryQueue.length,0);
  assert.match(p.V.history(),/Retry weekly tab/);
  const oldLog=JSON.stringify(tabs.Log.rows);
  await p.A.retryWeek({id:s.id});
  assert.deepEqual(page.rows[5].slice(10),[135,8,9,'']);
  assert.equal(p.S.weekNotice,undefined);
  page.rows[5][11]=6;
  await p.A.retryWeek({id:s.id});
  assert.equal(page.rows[5][11],6);
  assert.match(p.U.repairMessage,/Kept existing/);
  const bad=p.S.history[0].rows.map(r=>({...r,sets:[999]}));
  assert.equal(send({action:'repairWeeks',rows:bad}).ok,false);
  assert.equal(JSON.stringify(tabs.Log.rows),oldLog);
});

// One phone finished on a different spreadsheet before the crew switched.
async function movedWorkout(){
  const source=backend(),dest=backend(),page=addWeek(dest.tabs,2),requests=[];
  const controls={accept:true,route:data=>dest.send(data)};
  let moved=false;
  const p=phone(data=>{
    if(!moved)return source.send(data);
    requests.push(data);
    return controls.route(data);
  },{confirm:()=>controls.accept,alert:msg=>controls.alert=msg});
  const {S,U,A}=p;
  S.people=['a','b','c'].map(id=>({id,name:'Example '+id.toUpperCase()}));
  A.hybrid();
  U.present=S.people.map(x=>x.id);U.week=2;U.workout=p.gWorkouts()[0].id;
  A.start();
  const id=S.session.cur;
  S.weights={a:{[id]:135},b:{[id]:105},c:{[id]:115}};
  logReps(p,'a',[10,10,10]);logReps(p,'b',[8]);skip(p,'b');logReps(p,'b',[7]);
  logReps(p,'c',[9,8]);
  await A.finish();
  const h=S.history[0];
  assert.equal(S.queue.length,0);
  assert.equal(source.tabs.Log.rows.length,4);
  S.history.push({id:'other',date:h.date,rows:[{id:'other-a',exercise:'Other',person:'Example A',sets:[1]}]});
  moved=true;
  p.document.change({target:{dataset:{bind:'settings.syncUrl',url:''},value:'mock/ABC123/exec'}});
  await p.sync();
  assert.ok(dest.tabs.Weights);
  assert.equal(dest.tabs.Log,undefined);
  requests.length=0;
  return {p,h,source,dest,controls,requests,page};
}

test('An empty destination needs separate confirmation to copy one workout with the same sets, IDs and weights',async()=>{
  const {p,h,source,dest,controls,requests,page}=await movedWorkout();
  const {A,U,S}=p,before=JSON.stringify([source.tabs,S.history,S.weights,dest.tabs.Weights,dest.tabs.Config]);
  await A.retryWeek(h);
  assert.equal(dest.tabs.Log,undefined);
  assert.match(p.V.history(),/Copy workout to Log/);
  assert.match(p.V.history(),/ABC123/);
  controls.accept=false;await A.restoreLog();
  assert.equal(dest.tabs.Log,undefined);
  A.cancelRestore();assert.ok(!U.missingLog);
  controls.accept=true;await A.retryWeek(h);
  await Promise.all([A.restoreLog(),A.restoreLog()]);
  const posts=requests.filter(x=>x?.action==='logV2');
  assert.equal(posts.length,1);
  assert.deepEqual(posts[0],JSON.parse(JSON.stringify({action:'logV2',rows:h.rows})));
  assert.deepEqual(dest.tabs.Log.rows,source.tabs.Log.rows);
  assert.deepEqual(page.rows[5].slice(2),[105,8,'',7,115,9,8,'',135,10,10,10]);
  assert.match(U.repairMessage,/Saved to Log.*Week 02/);
  assert.equal(S.weights.a[h.rows.find(r=>r.pid==='a').exerciseId],140);
  assert.equal(JSON.stringify([source.tabs,S.history,S.weights,dest.tabs.Weights,dest.tabs.Config]),before);
  assert.equal(S.queue.length+S.entryQueue.length,0);
  assert.equal(dest.tabs.Entries,undefined);
  assert.doesNotMatch(p.V.history(),/Copy workout to Log/);
});

test('Losing the copy receipt leaves no queued replay and a new weekly check finds the original rows',async()=>{
  const {p,h,dest,controls,requests,page}=await movedWorkout();
  page.rows[5][2]=100;
  controls.route=data=>{
    const reply=dest.send(data);
    if(data?.action==='logV2')throw Error('signal lost');
    return reply;
  };
  await p.A.retryWeek(h);await p.A.restoreLog();
  assert.match(p.U.repairMessage,/unconfirmed/);
  assert.equal(p.S.queue.length,0);
  await p.A.retryWeek(h);
  assert.ok(!p.U.missingLog);
  assert.match(p.U.repairMessage,/Kept existing/);
  assert.equal(page.rows[5][2],100);
  assert.equal(dest.tabs.Log.rows.length,4);
  assert.equal(requests.filter(x=>x?.action==='logV2').length,1);
});

test('Refuse to copy if the Log, address, setup, session, roster or queued rows change',async()=>{
  for(const kind of ['existing','address','setup','session','roster','queue','conflict','deleted']){
    const {p,h,dest,requests}=await movedWorkout();
    await p.A.retryWeek(h);assert.ok(p.U.missingLog);
    if(kind==='existing')dest.send({action:'logV2',rows:[{...h.rows[0],weight:555,hybrid:null}]});
    if(kind==='address')p.S.settings.syncUrl='mock/DEF456/exec';
    if(kind==='setup')dest.send({action:'configV2',baseTs:dest.send().ts,config:p.cfg()});
    if(kind==='session')beginHybrid(p);
    if(kind==='roster')p.S.people[1].name='Different';
    if(kind==='queue')p.S.queue.push(h.rows[1]);
    if(kind==='conflict')p.U.conflict=1;
    if(kind==='deleted')p.S.history=[];
    await p.A.restoreLog();
    assert.ok(!requests.some(x=>x?.action==='logV2'),kind);
    if(kind==='existing')assert.equal(dest.tabs.Log.rows[1][5],555);
    else assert.equal(dest.tabs.Log,undefined,kind);
  }
});

test('Neither a generic error nor a connection switch mid-check can trigger a copy',async()=>{
  const {p,h,dest,controls,requests}=await movedWorkout();
  controls.route=()=>{throw Error('offline')};
  await p.A.retryWeek(h);assert.ok(!p.U.missingLog);
  controls.route=dest.send;await p.A.retryWeek(h);assert.ok(p.U.missingLog);
  controls.route=data=>{
    if(data?.action==='repairWeeks')p.S.settings.syncUrl='mock/DEF456/exec';
    return dest.send(data);
  };
  await p.A.restoreLog();
  assert.equal(dest.tabs.Log,undefined);
  assert.ok(!requests.some(x=>x?.action==='logV2'));
});

test('Girls starts empty, syncs once and keeps its own workout and roster',async()=>{
  const {send}=backend(),p=hybridPhone(send),g=p.grp(),before=JSON.stringify(g);
  p.S.settings.syncUrl='mock';await p.sync();
  p.A.girls();p.A.girls();
  const girls=p.grp();
  assert.equal(girls.name,'Girls');
  assert.equal(p.S.groups.filter(g=>g.name==='Girls').length,1);
  assert.equal(girls.workouts.length+girls.people.length+girls.program.weeks.length,0);
  p.fields['#newP']={value:'Demo D'};p.A.addP();p.A.addW();
  assert.equal(girls.people.length,1);assert.equal(girls.workouts.length,1);
  assert.equal(JSON.stringify(g),before);
  await p.sync();
  const b=phone(send);await b.sync();
  b.A.pickG({id:girls.id});
  assert.equal(b.gPeople()[0].name,'Demo D');
  assert.equal(b.gWorkouts().length,1);
  assert.equal(b.gWorkouts()[0].ex.length,0);
});

test('A replacement is for today only and the weekly cell identifies what was really lifted',async()=>{
  const {tabs,send}=backend(),page=addWeek(tabs),p=hybridPhone(send);
  const s=beginHybrid(p),original=s.cur,to=p.S.exercises.find(e=>e.name==='Squat').id;
  const oldLineup=p.gWorkouts()[0].ex.slice();
  p.S.weights.a={[to]:105};
  p.fields['#replacement']={value:to};p.A.exerciseOptions();p.A.replaceExercise();
  assert.equal(s.cur,to);
  assert.deepEqual(p.gWorkouts()[0].ex,oldLineup);
  logReps(p,'a',[8]);
  p.fields['#replacement'].value=original;p.A.exerciseOptions();p.A.replaceExercise();
  assert.equal(s.cur,to);
  p.A.exerciseClose();p.A.exerciseOptions();p.A.omitExercise();
  assert.equal(s.cur,s.ex[1]);
  p.A.exSel({id:to});p.A.set({pid:'a',j:1});
  assert.equal(s.sets[to].a.length,1);
  p.A.exerciseOptions();p.A.omitExercise();
  assert.equal(s.omitted[to],false);
  await p.A.finish();p.S.settings.syncUrl='mock';await p.sync();
  assert.equal(tabs.Log.rows[1][4],'Squat');
  assert.deepEqual(page.rows[5].slice(10),['Used Squat · 105',8,'','']);
  assert.equal(page.rows[5][0],'Barbell Bench Press');
  assert.equal(beginHybrid(p).cur,original);
});

test('Linked exercise changes are host-only, preserve a departing guest, and capture the phone that entered each set',async()=>{
  const {a,b,c,id,tabs,send}=await linkedCrew(1,undefined,true);
  const to=a.S.exercises.find(e=>e.name==='Squat').id;
  assert.ok(a.S.session.link.tools);
  const guest={action:'sharedBar',key:b.S.session.link.key,revision:1,op:'swap',exercise:id,to,weights:[135,115,105]};
  assert.equal(send(guest).ok,false);
  assert.equal(send({...guest,op:'omit'}).ok,false);
  b.A.exerciseOptions();assert.ok(!b.U.exercise);
  await skip(c,'c','workout');await a.barRequest();
  a.fields['#replacement']={value:to};
  a.A.exerciseOptions();assert.ok(await a.A.replaceExercise(),a.U.barError);
  await b.barRequest();await c.barRequest();
  assert.equal(b.S.session.cur,to);assert.equal(c.S.session.ex[0],to);
  assert.deepEqual(Array.from(b.S.session.sets[to].c),[null,null,null]);
  await linkedWeight(a,'a',135);await linkedWeight(b,'b',105);
  await a.barRequest();await linkedReps(a,'a',0,7);
  await b.barRequest();await linkedReps(b,'b',0,8);
  await a.barRequest();
  const revision=a.S.session.link.revision;
  const blocked=send({...guest,to:id,exercise:to,revision,key:a.S.session.link.key});
  assert.equal(blocked.ok,false);
  a.A.exerciseOptions();await a.A.omitExercise();
  await b.A.refreshBar();
  assert.equal(b.S.session.cur,b.S.session.ex[1]);
  assert.equal(b.S.session.omitted[to],true);
  await a.A.finish();
  const entries=tabs.Entries.rows.filter(r=>r[7]==='reps');
  assert.equal(entries.length,2);assert.notEqual(a.S.phoneID,b.S.phoneID);
  assert.deepEqual(entries.map(r=>[r[2],r[5],r[11]]),[[a.S.phoneID,'Example A',7],[b.S.phoneID,'Example B',8]]);
  assert.ok(tabs.Entries.rows.every(row=>!JSON.stringify(row).includes(b.S.session.link.key)));
  assert.equal(tabs.Log.rows.length,3);
});

test('Reports use a local recipient list and screen context, excluding the roster, sheet URL and invitation codes',async()=>{
  const {a,id,send}=await linkedCrew(1);
  a.fields['#recipients']={value:'team@example.com, trainer@example.org'};
  a.fields['#feedback']={value:'Wrong screen & lost reps? Please check.'};
  a.fields['#reportState']={};
  a.A.report();
  const link=a.S.session.link,report=a.reportURL();
  assert.match(report,/^mailto:team@example.com,trainer@example.org\?/);
  assert.match(decodeURIComponent(report),/Wrong screen & lost reps\?/);
  assert.match(a.U.report,/Barbell Bench Press/);
  assert.match(a.U.report,/Linked host/);
  for(const secret of [link.key,...link.codes,'Example A','mock','team@example.com'])
    assert.ok(!a.U.report.includes(secret));
  assert.ok(!JSON.stringify(a.cfg()).includes('team@example.com'));
  assert.ok(!send().config.includes('example.com'));
  a.fields['#recipients'].value='invalid?bcc=injected@example.org';
  assert.equal(a.reportURL(),undefined);
  assert.match(a.fields['#reportState'].textContent,/valid/);
  a.A.closeReport();assert.equal(a.S.session.cur,id);
});

test('A setup conflict shows the differing weights and allows a safe return before any workout entry',async()=>{
  const {send}=backend(),a=hybridPhone(send),b=phone(send,{confirm:()=>true,alert:()=>{}});
  a.S.settings.syncUrl='mock';await a.sync();await b.sync();
  const id=a.gWorkouts()[0].ex[0];
  b.A.pickG({id:a.grp().id});beginHybrid(b);
  a.S.weights.a={[id]:115};a.save(1);await a.sync();
  b.S.weights.a={[id]:105};b.save(1);
  await b.A.startBar();
  assert.ok(!b.S.session.link);assert.match(b.U.linkIssue,/Compare/);
  assert.match(b.conflictCard(),/phone 105 \/ crew 115/);
  await b.A.backToSetup();assert.equal(b.S.session,null);
  assert.equal(b.S.weights.a[id],105);
  assert.equal(JSON.parse(send().config).weights.a[id],115);
  beginHybrid(b);logReps(b,'a',[7]);await b.A.backToSetup();
  assert.equal(b.S.session.sets[id].a[0],7);
});

test('Picking one overlapping weight keeps independent edits on both phones and lets the host link again',async()=>{
  const {send}=backend(),host=hybridPhone(send),other=phone(send);
  const [x,y,z]=host.gWorkouts()[0].ex;
  host.S.settings.syncUrl='mock';await host.sync();await other.sync();
  other.S.weights.a={[x]:150,[y]:95};other.save(1);await other.sync();
  host.S.weights.a={[x]:145,[z]:110};host.save(1);await host.sync();
  assert.match(host.conflictCard(),/Save selected weights/);
  assert.equal(host.U.review.overlaps.length,1);
  host.fields['#resolve-0']={value:'phone'};
  await host.A.resolveWeights();
  assert.equal(host.U.conflict,null);
  const after=JSON.parse(send().config);
  assert.deepEqual(after.weights.a,{[x]:145,[y]:95,[z]:110});
  beginHybrid(host);await host.A.startBar();
  assert.equal(host.S.session.link.host,true);
});

test('A stale choice cannot replace a newer weight, even if the review form was already open',async()=>{
  const {send}=backend(),a=hybridPhone(send),b=phone(send);
  a.S.settings.syncUrl='mock';await a.sync();await b.sync();
  const x=a.gWorkouts()[0].ex[0];
  b.S.weights.a={[x]:105};b.save(1);await b.sync();
  a.S.weights.a={[x]:95};a.save(1);await a.sync();
  b.S.weights.a[x]=115;b.save(1);await b.sync();
  a.fields['#resolve-0']={value:'phone'};
  await a.A.resolveWeights();
  assert.equal(a.S.weights.a[x],95);
  assert.equal(JSON.parse(send().config).weights.a[x],115);
  assert.match(a.conflictCard(),/Crew · 115/);
  a.fields['#resolve-0'].value='sheet';await a.A.resolveWeights();
  assert.equal(a.U.conflict,null);assert.equal(a.S.weights.a[x],115);
});

test('Direct weight edits in Crew carry local time, UTC time and installation ID without leaking the ID into setup',async()=>{
  const {send,tabs}=backend(),p=hybridPhone(send);
  const id=p.gWorkouts()[0].ex[0];
  p.S.settings.syncUrl='mock';await p.sync();
  p.document.change({target:{dataset:{bind:'weights.a.'+id,num:''},value:'100'}});
  await p.sync();
  const row=tabs.Entries.rows[1];
  assert.equal(row[2],p.S.phoneID);
  assert.equal(row[7],'working weight');
  assert.equal(row[9],100);
  assert.match(row[12],/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.equal(send().config.includes(p.S.phoneID),false);
});

test('On-screen digits replace the starting weight and support decimals, backspace and a separate corrected weight',()=>{
  const p=hybridPhone();
  for(const input of ['wIn','setWeight']){
    const field=p.fields['#'+input]={value:'95',dataset:{}};
    for(const key of ['1','0','2','.','.','4','back','5'])p.A.digit({input,key});
    assert.equal(field.value,'102.5');
  }
});

test('Linking waits for an active sync and manual refresh leaves a partially entered report alone',async()=>{
  const {send}=backend();
  let hold=false,resume;
  const p=hybridPhone(data=>hold&&!data?new Promise(resolve=>{resume=()=>resolve(send())}):send(data));
  p.S.settings.syncUrl='mock';await p.sync();beginHybrid(p);
  hold=true;
  const first=p.sync(),second=p.A.startBar();
  assert.equal(p.S.session.link,undefined);
  hold=false;resume();await Promise.all([first,second]);
  assert.equal(p.S.session.link.host,true);
  p.A.report();
  assert.equal(p.pollBar(),undefined);
  assert.equal(await p.barRequest(),false);
  p.A.closeReport();
  assert.ok(await p.A.refreshBar());
});

function historyCode(book,pid){
  book.ctx.showHistoryCodes();
  return book.ctx.PropertiesService.getScriptProperties().getProperty('liftcrew.history.'+pid);
}
async function pairPhone(p,pid,code){
  await p.sync();
  p.A.phoneLifter({id:pid});
  p.S.tab='history';
  p.fields['#historyCode']={value:code};
  await p.A.connectHistory();
}
function pastSet(pid,id,exerciseId,overrides={}){
  return {id:id+'-'+exerciseId+'-'+pid,date:'2026-03-02',workout:'Week 2 Push',exercise:'Press',person:'Example '+pid.toUpperCase(),
    weight:87.5,unit:'lb',sets:[7,0,8],...overrides};
}

test('Personal history restores only this lifter after a group Finish, including split loads, skipped slots and Last time',async()=>{
  const book=await weightCrew(),{host,send,tabs,x}=book;
  addWeek(tabs,2);
  const s=beginHybrid(host,0,2);
  logReps(host,'a',[8,9,9]);
  logReps(host,'b',[8]);skip(host,'b');logReps(host,'b',[7]);
  s.sw[x].b[2]=105;
  await host.A.finish();
  assert.equal(host.S.queue.length,0);
  const snapshot=JSON.stringify(tabs),code=historyCode(book,'b'),posted=[],stored={};
  const fresh=phone(d=>{if(d)posted.push(d);return send(d)},{confirm:()=>true,stored});
  await pairPhone(fresh,'b',code.toLowerCase().match(/.{6}/g).join('-'));
  assert.deepEqual(posted.map(d=>d.action),['historyV1']);
  assert.equal(fresh.S.personalLog.ready,true);
  const [h]=fresh.historyFor();
  assert.equal(h.id,s.id);
  assert.equal(h.name,s.name);
  assert.deepEqual(Array.from(h.rows,r=>[r.pid,r.weight,...r.sets,...(r.slots||[0])]),[['b',115,8,0],['b',105,7,2]]);
  assert.match(fresh.V.history(),/Example B/);
  assert.match(fresh.V.history(),/S3 · 7/);
  assert.doesNotMatch(fresh.V.history(),/Example A|Example C|retryWeek|delH|historyCode/);
  const ex=fresh.S.exercises.find(e=>e.id===x);
  assert.deepEqual(JSON.parse(JSON.stringify(fresh.lastResult(ex,'b').sets)),[[115,8],[105,7]]);
  assert.equal(fresh.lastResult(ex,'a'),undefined);
  await fresh.sync(true);await fresh.minute();
  assert.equal(fresh.historyFor().length,1);
  assert.equal(fresh.historyFor()[0].rows.length,2);
  assert.equal(fresh.S.history.length+fresh.S.queue.length,0);
  assert.equal(fresh.S.weights.b[x],115);
  assert.ok(!JSON.stringify(fresh.cfg()).includes(code)&&!fresh.V.history().includes(code));
  assert.equal(JSON.stringify(tabs),snapshot);
  const offline=phone(()=>{throw Error('offline')},{stored,confirm:()=>true});
  await offline.sync();
  assert.equal(offline.historyFor()[0].id,s.id);
  assert.equal(offline.lastResult(ex,'b').sets[1][0],105);
  offline.A.forgetHistory();
  assert.equal(offline.historyFor().length,0);
  assert.ok(!stored.value.includes(code));
  assert.equal(JSON.stringify(tabs),snapshot);
});

test('History reads require matching private codes even for identical names, and reset revokes only those codes',async()=>{
  const book=await weightCrew(),{ctx,send,tabs,ui,x}=book;
  ctx.onOpen();
  assert.deepEqual(ui.items.map(i=>i.action),['editFutureWeeks','showHistoryCodes','resetHistoryCodes']);
  const a=historyCode(book,'a'),b=historyCode(book,'b');
  assert.ok(a&&b&&a!==b);
  assert.equal(historyCode(book,'a'),a);
  const body={action:'historyV1',baseTs:send().ts,pid:'b'};
  assert.equal(send({...body,code:a}).historyDenied,true);
  assert.equal(send(body).historyDenied,true);
  assert.equal(send({...body,code:b}).rows.length,0);
  assert.ok(!tabs.Log);
  send({action:'logV2',rows:[pastSet('a','one',x,{person:'Example B'}),pastSet('b','two',x,{person:'Old name'}),pastSet('b','bad',x,{id:'no-owner'})]});
  assert.deepEqual(send({...body,code:b}).rows.map(r=>r.person),['Old name']);
  assert.equal(send({...body,code:b,baseTs:-1}).ok,false);
  assert.ok(!JSON.stringify(send()).includes(a)&&!JSON.stringify(send()).includes(b));
  const fresh=phone(send,{confirm:()=>true});
  await pairPhone(fresh,'b',a);
  assert.equal(fresh.S.personalLog,undefined);
  assert.match(fresh.V.history(),/current history code/);
  await pairPhone(fresh,'b',b);
  assert.equal(fresh.historyFor().length,1);
  const store=ctx.PropertiesService.getScriptProperties();
  store.setProperty('unrelated','other');
  ctx.resetHistoryCodes();
  assert.equal(historyCode(book,'b'),b);
  ui.answer='yes';ctx.resetHistoryCodes();
  assert.notEqual(historyCode(book,'b'),b);
  assert.equal(store.getProperty('unrelated'),'other');
  assert.equal(send({...body,code:b}).historyDenied,true);
  await fresh.minute();
  assert.equal(fresh.S.personalLog,undefined);
  assert.equal(fresh.historyFor().length,0);
});

test('Personal Log merges local and remote copies by row ID and keeps new sessions on the same date separate',async()=>{
  const book=await weightCrew(),{host,send,tabs,x}=book;
  const s=beginHybrid(host,0,2);
  logReps(host,'a',[8]);logReps(host,'b',[7]);
  await host.A.finish();
  const source=JSON.stringify(host.S.history);
  await pairPhone(host,'b',historyCode(book,'b'));
  assert.equal(host.historyFor().length,1);
  assert.equal(host.historyFor()[0].rows.length,1);
  assert.match(host.V.history(),/retryWeek/);
  assert.doesNotMatch(host.V.history(),/Example A/);
  assert.equal(host.S.history[0].rows.length,2);
  const ts=send().ts;
  send({action:'logV2',rows:[pastSet('b','again',x,{date:s.date})]});
  assert.equal(send().ts,ts);
  await host.minute();await host.minute();
  assert.equal(host.historyFor().length,2);
  assert.equal(host.historyFor()[0].id,'again');
  assert.equal(host.lastResult({id:x},'b').sets[0][0],87.5);
  assert.equal(host.S.personalLog.rows.length,2);
  assert.equal(JSON.stringify(host.S.history),source);
  host.A.phoneLifter({id:''});
  assert.equal(host.S.personalLog,undefined);
  assert.equal(host.historyFor(),host.S.history);
  assert.match(host.V.history(),/Example A/);
  assert.equal(tabs.Log.getLastRow(),4);
});

test('Personal history pages through other lifters, preserves a date and 10 sets, and retries interrupted reads atomically',async()=>{
  const book=await weightCrew(),{send,tabs,x}=book;
  const queries=[];
  let fail=false;
  const p=phone(d=>{
    if(d?.action==='historyV1'){
      queries.push(d.after);
      if(fail&&d.after===500)throw Error('offline');
    }
    return send(d);
  },{confirm:()=>true});
  const many=Array.from({length:500},(_,i)=>pastSet('a','other'+i,x));
  const extra=pastSet('c','later',x,{sets:[0,1,2,3,4,5,6,7,8,9]});
  send({action:'logV2',rows:[...many,extra]});
  tabs.Log.rows[501][1]=new Date('2026-03-05T15:37:00Z');
  await pairPhone(p,'c',historyCode(book,'c'));
  assert.deepEqual(queries,[0,500]);
  assert.equal(p.historyFor()[0].date,'2026-03-05');
  assert.equal(p.historyFor()[0].rows[0].sets.length,10);
  send({action:'logV2',rows:[pastSet('c','late',x)]});
  await p.minute();assert.equal(queries.at(-1),501);
  assert.equal(p.historyFor().length,2);
  tabs.Log.rows[501][5]=77;
  fail=true;await p.sync(true);
  assert.match(p.V.history(),/Could not refresh history/);
  assert.equal(p.historyFor()[0].rows[0].weight,87.5);
  fail=false;await p.sync(true);
  assert.equal(p.historyFor()[0].rows[0].weight,77);
  assert.equal(p.U.logNotice,'');
  tabs.Log.rows.pop();
  await p.minute();
  assert.equal(p.historyFor().length,1);
  assert.equal(p.S.personalLog.after,501);
});

test('Personal history cannot follow a new phone owner or connection, or change an active workout',async()=>{
  const book=await weightCrew(),{send,x}=book;
  send({action:'logV2',rows:[pastSet('b','first',x)]});
  let intervene,requests=0;
  const p=phone(d=>{
    if(d?.action==='historyV1'){
      requests++;intervene?.();
    }
    return send(d);
  },{confirm:()=>true});
  const code=historyCode(book,'b');
  intervene=()=>p.A.phoneLifter({id:'c'});
  await pairPhone(p,'b',code);
  assert.equal(p.S.personalLog,undefined);assert.equal(p.S.phoneLifter,'c');
  intervene=null;
  await pairPhone(p,'b',code);assert.equal(requests,2);
  p.U.present=['b'];p.U.week=2;p.U.workout=p.gWorkouts()[0].id;p.A.start();
  logReps(p,'b',[8]);
  const active=JSON.stringify(p.S.session);
  await p.sync(true);
  assert.equal(JSON.stringify(p.S.session),active);assert.equal(requests,2);
  await p.A.finish();
  const original=JSON.stringify(p.S.history);
  intervene=()=>p.document.change({target:{value:'mock/ABC123/exec',dataset:{url:'',bind:'settings.syncUrl'}}});
  await p.sync(true);
  assert.equal(p.S.personalLog,undefined);
  assert.equal(JSON.stringify(p.S.history),original);
  const count=requests;await p.sync(true);assert.equal(requests,count);
  assert.ok(!JSON.stringify(p.S).includes(code));
});

test('Personal Log stays compatible with an older script and never sends a history code to it',async()=>{
  const book=await weightCrew(),requests=[];
  let old=false;
  const p=phone(d=>{
    if(d)requests.push(d.action);
    const result=book.send(d);
    if(old)delete result.personalLog;
    return result;
  },{confirm:()=>true});
  await pairPhone(p,'a',historyCode(book,'a'));
  assert.deepEqual(requests,['historyV1']);
  old=true;await p.minute();await p.sync(true);
  assert.deepEqual(requests,['historyV1']);
  assert.match(p.V.history(),/Update the existing Apps Script/);
  p.A.forgetHistory();
  assert.doesNotMatch(p.V.history(),/connectHistory/);
  assert.ok(!book.tabs.Log);
});

test('Personal Log exports only the selected person and keeps private codes and downloads out of session sharing',async()=>{
  const book=await weightCrew(),{send,host,x,ui}=book;
  host.S.people[2].name='<input value="bad">';
  host.save(1);await host.sync();
  const code=historyCode(book,'b');
  assert.match(ui.html,/&lt;input/);
  assert.equal((ui.html.match(/<input readonly/g)||[]).length,3);
  assert.ok(ui.html.includes(code.match(/.{6}/g).join('-')));
  const rows=[pastSet('a','one',x),pastSet('b','one',x,{exercise:'=1+1'}),pastSet('b','two',x,{exercise:'<img src=x>'})];
  send({action:'logV2',rows});
  let start,share;
  const p=phone(d=>{if(d?.op==='start')start=d;return send(d)},{confirm:()=>true});
  await pairPhone(p,'b',code);
  p.S.history=[{id:'one',date:rows[0].date,name:'Push',rows:rows.slice(0,2)}];
  p.navigator.canShare=()=>true;
  p.navigator.share=async data=>{share=data};
  p.A.share({id:'one'});
  assert.match(share.text,/Example B/);assert.doesNotMatch(share.text,/Example A/);
  p.A.csv();
  const csv=await share.files[0].text();
  assert.equal(csv.split('\r\n').length,3);
  assert.match(csv,/"'=1\+1"/);
  assert.doesNotMatch(csv,/Example A/);
  assert.doesNotMatch(p.V.history(),/<img src=x>/);
  p.A.report();
  assert.ok(!csv.includes(code)&&!p.U.report.includes(code));
  p.A.closeReport();
  p.S.history=[];
  p.A.pickG({id:host.grp().id});
  beginHybrid(p);await p.A.startBar();
  assert.ok(start&&p.S.session.link?.host);
  assert.ok(!JSON.stringify(start).includes(code));
  assert.equal(start.previous[0][1],null);
  assert.equal(p.lastResult({id:x},'b').sets[0][0],87.5);
});

test('Live sync refreshes a joined phone on Log and Settings before Finish, even with unchanged setup',async()=>{
  const {a,b,id,send,tabs}=await linkedCrew(2,undefined,true);
  const stamp=send().ts;
  b.S.tab='history';
  await linkedReps(a,'a',0,9);
  assert.equal(b.S.session.sets[id].a.length,0);
  await b.A.sync();
  assert.equal(b.S.session.sets[id].a[0],9);
  assert.match(b.V.history(),/Live workout/);
  assert.match(b.V.history(),/140 lb × 9/);
  assert.match(b.fields['#app'].innerHTML,/140 lb × 9/);
  b.S.tab='settings';await linkedReps(a,'a',0,11);
  await b.pollBar();
  assert.match(b.V.settings(),/140 lb × 11/);
  assert.equal(send().ts,stamp);
  assert.ok(!tabs.Log);
  assert.equal(b.S.history.length+b.S.queue.length,0);
  await a.A.finish();await b.A.sync();
  assert.equal(b.S.session,null);
  assert.doesNotMatch(b.V.history(),/class="card liveWorkout"/);
  assert.equal(tabs.Log.rows.length,2);
});

test('Live view gives only paired participants a read-only preview, then switches to personal history',async()=>{
  const book=await weightCrew(),{host,send,tabs,x}=book;
  const b=phone(send,{confirm:()=>true}),c=phone(send,{confirm:()=>true});
  const code=historyCode(book,'b');
  await pairPhone(b,'b',code);await pairPhone(c,'c',historyCode(book,'c'));
  b.S.tab='settings';assert.match(b.V.settings(),/Live viewing available/);b.S.tab='history';
  beginHybrid(host,0,2);await host.A.startBar();
  const hostKey=host.S.session.link.key,invite=host.S.session.link.codes[1];
  await linkedReps(host,'b',0,9);
  await b.A.sync();await c.A.sync();
  assert.equal(b.S.session,null);
  assert.match(b.V.history(),/Live workout · Watching/);
  assert.match(b.V.history(),/115 lb × 9/);
  assert.match(b.vStart(),/115 lb × 9/);
  assert.doesNotMatch(c.V.history(),/115 lb × 9|Live workout · Watching/);
  const preview={action:'liveViewV1',baseTs:b.S.cfgTs,pid:'b',code};
  assert.equal(send({...preview,pid:'a'}).historyDenied,true);
  assert.equal(send({...preview,code:invite}).historyDenied,true);
  assert.equal(send({...preview,baseTs:1}).live,null);
  assert.equal(send({action:'sharedBar',op:'read',key:code}).ok,false);
  const exposed=JSON.stringify(send(preview));
  for(const secret of [hostKey,invite,code,'previous','codes','key','phone'])assert.ok(!exposed.includes(secret));
  assert.ok(!JSON.stringify(b.S).includes(invite));
  assert.equal(b.S.queue.length+b.S.history.length+b.S.personalLog.rows.length,0);
  await linkedReps(host,'a',0,7);
  await b.pollBar();
  assert.match(b.V.history(),/100 lb × 7/);
  await host.A.exSel({id:host.S.session.ex[1]});await b.pollBar();
  assert.match(b.V.history(),/Incline Barbell Bench Press/);
  assert.ok(!tabs.Log);
  await host.A.finish();await b.pollBar();await b.sync();
  assert.ok(!b.U.watch);
  assert.equal(b.historyFor().length,1);
  assert.deepEqual(Array.from(b.historyFor()[0].rows,r=>[r.pid,r.exerciseId,r.sets[0]]),[['b',x,9]]);
  assert.equal(tabs.Log.rows.length,3);
});

test('Live view does not follow a different lifter, interrupted sync, or an older host without sharing',async()=>{
  const book=await weightCrew(),{host,send,ctx,ui}=book;
  let offline=false,change=false;
  const b=phone(d=>{
    if(d?.action==='liveViewV1'){
      if(offline)throw Error('offline');
      if(change)b.A.phoneLifter({id:'c'});
    }
    return send(d);
  },{confirm:()=>true});
  await pairPhone(b,'b',historyCode(book,'b'));
  beginHybrid(host,0,2);await host.A.startBar();
  await b.minute();
  assert.match(b.V.history(),/Live workout · Watching/);
  offline=true;await b.pollBar();assert.match(b.V.history(),/Updates paused/);
  offline=false;await b.pollBar();assert.doesNotMatch(b.V.history(),/Updates paused/);
  change=true;await b.pollBar();assert.ok(!b.U.watch);
  assert.doesNotMatch(b.V.history(),/Live workout · Watching/);
  change=false;await pairPhone(b,'b',historyCode(book,'b'));
  ui.answer='yes';ctx.resetHistoryCodes();
  await b.pollBar();
  assert.ok(!b.U.watch&&!b.S.personalLog);
  const store=ctx.PropertiesService.getScriptProperties(),key='liftcrew.rotation.v1';
  const room=JSON.parse(store.getProperty(key));delete room.board.liveView;store.setProperty(key,JSON.stringify(room));
  await pairPhone(b,'b',historyCode(book,'b'));
  assert.ok(!b.U.watch);
  assert.match(b.V.history(),/Join with a workout code/);
});

test('Week-to-week defaults match lifter, movement, planned day and set position without awarding progress in advance',async()=>{
  const {host:p,x}=await weightCrew();
  const s=beginHybrid(p,0,2);
  logReps(p,'a',[10,9,8]);
  logReps(p,'b',[7]);skip(p,'b');logReps(p,'b',[11]);
  s.sw[x].b[2]=125;
  await p.A.finish();
  const wrap=(id,day,week,reps)=>({id,name:'Other',date:p.today(),rows:[{pid:'a',exerciseId:x,weight:125,unit:'lb',sets:reps,hybrid:{week,day}}]});
  p.S.history.unshift(wrap('later','Friday',2,[17,17,17]),wrap('old','Monday',1,[15,15,15]));
  const next=beginHybrid(p,0,3);
  assert.equal(next.sets[x]?.a?.length||0,0);
  assert.equal(next.entries?.length||0,0);
  const reps=pid=>Array.from(p.vSession().matchAll(new RegExp('data-act="set" data-pid="'+pid+'" data-j="[0-9]+">([0-9]+)</button>','g')),m=>+m[1]).slice(-3);
  assert.deepEqual(reps('a'),[10,9,8]);assert.deepEqual(reps('b'),[7,8,11]);
  for(let j=0;j<3;j++)for(const pid of ['a','b'])p.A.set({pid,j});
  assert.deepEqual(Array.from(next.sets[x].a),[10,9,8]);
  assert.deepEqual(Array.from(next.sets[x].b),[7,8,11]);
  assert.equal(next.entries[0].reps,10);
  p.A.set({pid:'a',j:0});p.fields['#rIn'].value=6;p.A.rDone();
  assert.equal(next.sets[x].a[0],6);
  await p.A.finish();
  assert.equal(p.S.weights.a[x],100);
  const missed=beginHybrid(p,0,5);p.A.set({pid:'a',j:0});
  assert.equal(missed.sets[x].a[0],8);
});

test('Previous reps come from the downloaded workout week, including zero and holes across load changes',async()=>{
  const book=await weightCrew(),{send,x,host}=book;
  const start=beginHybrid(host,0,2);
  logReps(host,'b',[0]);skip(host,'b');logReps(host,'b',[9]);start.sw[x].b[2]=105;
  await host.A.finish();
  const b=phone(send,{confirm:()=>true});
  await pairPhone(b,'b',historyCode(book,'b'));
  b.A.pickG({id:host.grp().id});b.U.week=3;b.U.workout=b.gWorkouts()[0].id;b.U.present=['b'];b.A.start();
  for(let j=0;j<3;j++)b.A.set({pid:'b',j});
  assert.deepEqual(Array.from(b.S.session.sets[x].b),[0,8,9]);
  assert.equal(b.S.weights.b[x],115);
  assert.ok(!b.S.queue.length);
});

test('Previous reps prefill the linked editor by training day, including a different most recent session',async()=>{
  const {host,send,x}=await weightCrew();
  const previous=beginHybrid(host,0,2);
  logReps(host,'b',[10,9,8]);previous.sw[x].b[1]=110;
  await host.A.finish();
  host.S.history.unshift({date:host.today(),name:'Wk 2 · Friday',rows:[
    {pid:'b',exerciseId:x,weight:100,unit:'lb',sets:[6],hybrid:{week:2,day:'Friday'}}]});
  beginHybrid(host,0,3);await host.A.startBar();
  const guest=phone(send,{confirm:()=>true});
  await guest.sync();guest.A.phoneLifter({id:'b'});
  guest.fields['#barJoin'].value=host.S.session.link.codes[1];
  await guest.A.joinBar();
  assert.match(guest.vSession(),/Last time<\/b> 100 lb × 6/);
  guest.A.set({pid:'b',j:0});
  assert.equal(guest.U.reps.val,10);
  assert.equal(guest.S.session.sets[x].b.length,0);
  guest.fields['#rIn'].value='7';await guest.A.rDone();
  await host.A.sync();assert.equal(host.S.session.sets[x].b[0],7);
  await linkedReps(host,'a',0,8);await guest.A.sync();
  guest.A.set({pid:'b',j:1});assert.equal(guest.U.reps.val,9);
  guest.A.rClose();assert.equal(guest.S.session.sets[x].b.length,1);
});

test('Live view keeps one-phone workouts local and older deployments can still use invitations',async()=>{
  const book=await weightCrew(),{host,send,x}=book;
  const b=phone(send,{confirm:()=>true});
  await pairPhone(b,'b',historyCode(book,'b'));
  host.A.phoneLifter({id:'a'});
  const s=beginHybrid(host,0,2);await host.A.soloBar();
  logReps(host,'b',[9]);
  await b.A.sync();assert.ok(!b.U.watch);assert.ok(!book.tabs.Log);
  assert.match(host.vSession(),/Sets stay here until Finish/);
  assert.equal(s.sets[x].b[0],9);
  await host.A.finish();await b.A.sync();
  assert.equal(b.historyFor().length,1);
  const old=phone(d=>{
    if(d?.action==='liveViewV1')throw Error('unexpected live view');
    const r=send(d);delete r.liveView;return r;
  },{confirm:()=>true});
  await old.sync();old.A.pickG({id:host.grp().id});
  old.S.tab='settings';assert.match(old.V.settings(),/deployment for live viewing/);
  beginHybrid(old,0,3);await old.A.startBar();
  assert.ok(old.S.session.link.host);
  await b.A.sync();assert.ok(!b.U.watch);
  b.fields['#barJoin'].value=old.S.session.link.codes[1];
  await b.A.joinBar();assert.equal(b.S.session.link.me,'b');
  b.A.set({pid:'b',j:0});
  assert.equal(b.U.reps.val,9);
});
