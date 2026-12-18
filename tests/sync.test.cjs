const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const script = fs.readFileSync('google-sheet-script.gs','utf8');
const app = fs.readFileSync('index.html','utf8').split('<script>')[1].split('</script>')[0];

// In-memory Apps Script services. No network or real spreadsheet.
class Sheet {
  rows = [];
  columns = 26;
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
    return {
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
  const book={getSheetByName:n=>tabs[n],insertSheet:n=>tabs[n]=new Sheet()};
  const ctx=vm.createContext({
    SpreadsheetApp:{getActiveSpreadsheet:()=>book,flush(){}},
    LockService:{getScriptLock:()=>lock},
    ContentService:{MimeType:{},createTextOutput:s=>({setMimeType:()=>JSON.parse(s)})},
    Date:{now:()=>100}
  });
  vm.runInContext(script,ctx);
  const send=data=>data?ctx.doPost({postData:{contents:JSON.stringify(data)}}):ctx.doGet();
  return {tabs,send};
}

function phone(send,stored){
  const noop=()=>{},modelScript=new EventTarget();
  const ctx=vm.createContext({
    document:{addEventListener:noop,querySelector:s=>s==='#athleteModel'?modelScript:{}},window:{addEventListener:noop},
    location:{hostname:'localhost'},navigator:{},localStorage:{getItem:()=>stored?.value,setItem:(_,v)=>{if(stored)stored.value=v}},
    requestAnimationFrame:f=>ctx.frame=f,setInterval:noop,setTimeout:noop,clearTimeout:noop,AbortController,
    fetch:async(url,options)=>{
      assert.equal(url,'mock');
      const reply=await send(options.body&&JSON.parse(options.body));
      return {json:async()=>reply};
    }
  });
  vm.runInContext(app,ctx);
  return {modelScript,tick:t=>ctx.frame(t),window:ctx.window,document:ctx.document,...vm.runInContext("S.settings.syncUrl='mock';S.needInit=true;({S,U,A,sync,save,suggest,learn,effort,cfg,applyCfg,grp,gPeople,gWorkouts,wk,wOf,parseWeeks,wkStr,today,ANIM,animKey,animSVG,pose,demoCard,athlete3D,motionPlayer,rowsFor,demoLoad,vSession,targets,targetText,V,vStart,datedPlan,saveDay,conflictCard,outsideProgram,pweek,barSVG,slidePlates})",ctx)};
}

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
  const p=phone(undefined,stored),saved=JSON.parse(stored.value);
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
