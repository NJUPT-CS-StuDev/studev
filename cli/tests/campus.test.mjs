// Serve only the pulled release. The executable has no access to an author's guide or to real credentials.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { offlineRelease } from '../../web/pwa/release.ts';
import { fixture, withMcp } from './platform.mjs';

const exe = fileURLToPath(new URL('../target/' + (process.env.PROFILE || 'debug') + '/studev' +
  (process.platform === 'win32' ? '.exe' : ''),import.meta.url));
const release = await offlineRelease();
const resource = path => readFileSync(new URL('../../public'+path, import.meta.url));
const calendar = JSON.parse(resource(release.base+'/calendar.json'));

// Encode one released class as the UCS-2 text stream used in a timetable export.
function timetable(meeting) {
  const lines=['2026-2027学年第1学期','星期'+'一二三四五六日'[meeting.weekday-1],
    meeting.periods.join('-'),meeting.course.name,
    '周数:'+meeting.weeks.map(w=>w+'周').join(',')+'/校区:'+meeting.campus+
    '/场地:'+meeting.location+'/教师:'+meeting.teachers.map(t=>t.name).join('、')];
  const stream=lines.map(text=>'1 0 0 1 1 1 Tm\n('+
    Buffer.from(text,'utf16le').swap16().toString('latin1').replace(/[()\\]/g,'\\$&')+')Tj\n').join('');
  return Buffer.concat([Buffer.from('%PDF-1.4\n/UniGB-UCS2-H\nstream\n'),
    deflateSync(Buffer.from(stream,'latin1')),Buffer.from('\nendstream\n%%EOF')]).toString('base64');
}

async function mirror(t) {
  const seen = [], pointerPorts = [];
  const campus = createServer((req,res) => {
    const path=decodeURI(req.url);
    seen.push([req.method,path,req.headers.authorization,req.headers.range]);
    if (path==='/campus-release-v5.json') {
      pointerPorts.push(req.socket.remotePort);
      return res.end(JSON.stringify(release));
    }
    if (!release.all.includes(path)) return res.writeHead(404).end();
    const buf=resource(path);
    // Local static servers may ignore ranges. Exercise both branches in one query.
    if (req.headers.range && !path.endsWith('/pack-000.bin')) {
      const [a,b]=req.headers.range.slice('bytes='.length).split('-').map(Number);
      res.setHeader('Content-Range','bytes '+a+'-'+b+'/'+buf.length);
      return res.writeHead(206).end(buf.subarray(a,b+1));
    }
    res.end(buf);
  });
  campus.listen(0,'127.0.0.1');
  await once(campus,'listening');
  t.after(()=>new Promise(resolve=>campus.close(resolve)));
  t.after(()=>assert.ok(seen.every(([method,,auth])=>method==='GET' && !auth)));
  return {seen,pointerPorts,url:'http://127.0.0.1:'+campus.address().port};
}

test('consecutive MCP reads reuse public connections and check the current release each time', async t => {
  const {url,pointerPorts}=await mirror(t);
  const env={SystemRoot:process.env.SystemRoot,STUDEV_CAMPUS_URL:url,STUDEV_MCP_TOOLS:'campus_guide'};
  await withMcp(env,async tool=>{
    for(let i=0;i<4;i++) assert.deepEqual((await tool('campus_guide',{})).guide,calendar.guide);
  });
  assert.equal(pointerPorts.length,4);
  assert.ok(new Set(pointerPorts).size<pointerPorts.length);
});

test('campus commands use the published map, index and texts without a session', async t => {
  const {url,seen}=await mirror(t);
  const {cli,seen:platform}=await fixture(t,url);
  const terminal=cli('must-not-leave-platform');
  const golden=JSON.parse(readFileSync(new URL('../../scripts/parity/golden.json',import.meta.url)));
  const env={SystemRoot:process.env.SystemRoot,STUDEV_CAMPUS_URL:url};
  await withMcp(env,async(tool,tools)=>{
    assert.ok(!tools.some(t=>t.name==='schedule_slots'));
    for(const op of ['place','nearby','route','course','curriculum','schedule','search','read']){
      const entry=tools.find(t=>t.name==='campus_'+op);
      assert.equal(entry.annotations.readOnlyHint,true);
    }
    for (const op of ['course','schedule','curriculum']) {
      for (const {said,...args} of golden.answers[op]) {
        if(args.grade===null) delete args.grade;
        if(op==='schedule') args.term='2026-2027-1';
        const {release:r,date,timeZone,term,next,...output}=await tool('campus_'+op,args);
        assert.deepEqual(output,said);
        assert.equal(r.version,release.version);
        if(op==='schedule') assert.equal(term,args.term);
      }
    }
    const course=await terminal('campus course --course JS160201S');
    const {id,title}=course.chapters[0].topics[0];
    assert.equal((await tool('campus_read',{id})).title,title);
    const schedule=await terminal('campus schedule --of B240402 --term 2026-2027-2');
    assert.ok(schedule.meetings.length);
    if(schedule.next)assert.ok((await tool('campus_schedule',{of:'B240402',term:schedule.term,offset:String(schedule.next)})).meetings.length);
    for(const {query,found} of golden.finding.queries){
      const {items}=await tool('campus_place',{query});
      assert.deepEqual(items.map(p=>p.id),found);
    }
    for(const {near,what,found} of golden.finding.around){
      const {places}=await tool('campus_nearby',{near,what});
      assert.deepEqual(places.map(p=>[p.id,p.metres]),found);
    }
    const networkReads=()=>seen.filter(([,path])=>path.endsWith('/network.json')).length;
    const before=networkReads();
    const places=JSON.parse(resource(release.all.find(path=>path.endsWith('/entities.json'))));
    const unmarked=places.find(p=>p.kind==='room' && p.id!==p.routing.id &&
      places.some(q=>q.kind==='room' && q.parent===p.parent && q.id===q.routing.id));
    const cases=[
      ['仙林/教1-101','教1-101','walk','1','1'],
      ['教1-101','教1-201','bike','1','2'],
      ['仙林/教1/2','教1-201','walk','2','2'],
      ['教1-101','仙林/教1/2','walk','1','2'],
      ['教1-101','仙林/教1','walk','1',undefined],
    ];
    if(unmarked) {
      const door=places.find(p=>p.kind==='room' && p.parent===unmarked.parent && p.id===p.routing.id);
      cases.push([unmarked.id,door.id,'walk',unmarked.floor,door.floor],
        [door.id,unmarked.id,'walk',door.floor,unmarked.floor]);
    }
    for(const [from,to,mode,start,end] of cases){
      const p=await tool('campus_route',{from,to,mode});
      assert.equal(p.scope,'within-building');
      assert.equal(p.from_floor,start);
      assert.equal(p.to_floor,end);
      assert.ok(p.building);
      assert.ok(!('distance_m' in p || 'duration_s' in p || 'arrival' in p));
      assert.doesNotMatch(p.steps.join(' '),/入口|米/);
      if(mode==='bike')assert.deepEqual(p,await terminal('campus route --from '+from+' --to '+to+' --mode bike'));
    }
    const gate=await tool('campus_route',{from:'北门',to:'仙林/北门'});
    assert.equal(gate.scope,'same-place');
    assert.deepEqual(gate.steps,['起点和终点相同']);
    assert.ok(!('distance_m' in gate || 'duration_s' in gate || 'building' in gate));
    assert.equal(networkReads(),before);
    for(const {from,to,withinBuilding,fromFloor,toFloor} of golden.routing){
      const p=await tool('campus_route',{from,to});
      assert.equal(p.scope==='within-building',withinBuilding);
      if(!withinBuilding){
        assert.ok(p.distance_m>0 && p.duration_s>0);
        assert.ok(p.steps.at(-1).includes(to.split('/').at(-1)));
        if(fromFloor && toFloor && fromFloor!==toFloor)assert.match(p.steps.join(' '),/楼梯|电梯/);
      }
      assert.ok(p.steps.length);
    }
    const entrance=await tool('campus_route',{from:'仙林/教1',to:'教1-201'});
    assert.ok(entrance.distance_m>0 && entrance.duration_s>0);
    assert.match(entrance.steps.at(-1),/教1-201/);
    const ride=await terminal('campus route --from 教1-101 --to 教2-101 --mode bike');
    assert.equal(ride.scope,'to-entrance');
    assert.ok(ride.distance_m>0 && ride.duration_s>0);
    assert.equal(ride.arrival,'教2入口');
    assert.match(ride.steps.at(-1),/教2-101/);
    assert.deepEqual(ride,await tool('campus_route',{from:'教1-101',to:'教2-101',mode:'bike'}));
    const page=await terminal('campus search --query 计算机 --in 知识');
    assert.equal(page.items.length,6);
    assert.equal(page.next,6);
    const next=await tool('campus_search',{query:'计算机',in:'知识',offset:String(page.next)});
    assert.equal(next.count,page.count);
    assert.ok(!next.items.some(item=>item.id===page.items[0].id));
    for (const item of [page.items[0],(await tool('campus_search',{query:'计算机',in:'通知'})).items[0]]) {
      const read=await tool('campus_read',{id:item.id});
      assert.equal(read.title,item.title);
      assert.deepEqual(read,await terminal('campus read --id '+item.id));
      if(read.next)assert.equal((await tool('campus_read',{id:item.id,offset:String(read.next)})).id,item.id);
    }
  });
  assert.ok(seen.some(([,path,,range])=>path.endsWith('.bin') && /^bytes=[0-9]+-[0-9]+$/.test(range)));
  await terminal('campus route --from 教三 --to 图书馆 --mode fly',undefined,/walk/);
  await terminal('campus read --id ../',undefined,/16/);
  await terminal('campus search --query 计算机 --in 错误',undefined,/范围/);
  assert.deepEqual(platform,[]);
});

test('the terminal and MCP combine one release and only the chosen personal plan', async t => {
  const {seen,url}=await mirror(t);
  const requests=[];
  const term='2026-2027-1', date='2026-12-16', group='B240402';
  const tasks=[
    {id:'p',title:'阅读',date,start:490,due:{date}},
    {id:'step',parent:'p',title:'第一章',date,start:500,due:{date}},
    {id:'finished',title:'背单词',done:'2026-12-16T00:00:00Z'},
    {id:'removed',title:'废弃',date,start:510,due:{date},deleted:true},
  ];
  let snapshot={schedules:{[term]:{revision:3,plan:null}},settings:{class:{value:group}},tasks};
  const account=createServer(async(req,res)=>{
    if (req.headers.authorization!=='Bearer test-session') return res.writeHead(403).end();
    requests.push(req.url);
    if (req.url==='/api/platform/auth/session') return res.end(JSON.stringify({user:{id:'me'}}));
    if (req.url!=='/api/platform/sync') return res.writeHead(404).end();
    const chunks=[];
    for await(const c of req) chunks.push(c);
    const body=JSON.parse(Buffer.concat(chunks));
    const expected={client:'cli',account:'me',tasks:[]};
    if ('schedules' in body) expected.schedules=[{term}];
    assert.deepEqual(body,expected);
    res.end(JSON.stringify(snapshot));
  });
  account.listen(0,'127.0.0.1'); await once(account,'listening');
  t.after(()=>new Promise(resolve=>account.close(resolve)));
  const env={SystemRoot:process.env.SystemRoot,
    STUDEV_PLATFORM_TOKEN:'test-session', STUDEV_PLATFORM_URL:'http://127.0.0.1:'+account.address().port,
    STUDEV_CAMPUS_URL:url,
    STUDEV_MCP_TOOLS:'campus_guide,campus_exams,schedule_view,schedule_slots,schedule_import,schedule_export,task_list,task_suggestions'};
  const invoke=(args,data)=>new Promise((resolve,reject)=>{
    const child=execFile(exe,[...args.split(' '),...(data?['--data','-']:[])],
      {env,timeout:20000,maxBuffer:8*1024*1024},(e,out,err)=>e?reject(new Error(err)):resolve(args.includes('--raw')?out:JSON.parse(out)));
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify(data));
  });
  const reference=await invoke('campus guide');
  assert.deepEqual(reference.guide,calendar.guide);
  assert.deepEqual(reference.help,calendar.help??{});
  const exam=await invoke('campus exams --term '+term+' --class '+group);
  assert.deepEqual(exam.notice,calendar.guide.notices[term]??[]);
  assert.equal(exam.history,undefined);
  const archived=await invoke('campus exams --term '+term+' --class '+group+' --history');
  const {history,...current}=archived;
  assert.deepEqual(current,exam);
  const published=JSON.parse(resource(release.base+'/exams/'+term+'/index.json')).history;
  const record=JSON.parse(resource(release.base+'/exams/'+term+'/classes/'+group+'.json'));
  assert.deepEqual(history.flat(),published.map(v=>({...v,changes:record.changes.filter(c=>c.version===v.id)})).reverse());
  assert.equal(history[0].length,1);
  for(const set of history) if(set.length>1) assert.ok(set.every(v=>!v.baseline&&!v.changes.length));
  const week=await invoke('schedule view --scale week --date 2027-02-22 --class '+group,
    {settings:{run:{'2026-2027-2':{on:true,days:['2027-02-22'],adjust:1,
      window:{start:'2027-02-22',end:'2027-03-12',time:['06:15','07:00'],required:10}}}}});
  assert.equal(week.from,'2027-02-22');
  assert.equal(week.days.length,7);
  assert.equal(week.term,'2026-2027-2');
  assert.equal(week.morning.window.required,10);
  assert.equal(week.days[0].items.find(x=>x.kind==='run').start,375);
  assert.ok(week.days.some(d=>d.items.some(x=>x.kind==='class')));
  const summer=await invoke('schedule view --scale day --date 2027-08-28 --class B261501');
  const classes=await invoke('campus courses --date 2027-08-28 --class B261501');
  assert.ok(classes.items.some(i=>i.kind==='class'));
  assert.equal(summer.days[0].items.length,classes.items.length);
  assert.equal(summer.morning.window.end,'2027-07-04');
  const full=await invoke('schedule view --scale term --term '+term+' --class '+group);
  const items=full.days.flatMap(d=>d.items);
  assert.equal(full.from,calendar.terms.find(t=>t.schedule?.teaching===term).start);
  assert.equal(full.through,calendar.terms.find(t=>t.schedule?.teaching===term).end);
  assert.equal(full.scope,'public');
  assert.equal(full.coverage.tasks,'outside-coverage');
  assert.equal(full.coverage.exams,'class-reference');
  assert.ok(items.filter(x=>x.kind==='exam').every(x=>x.basis==='class-reference' && x.attendanceKey));
  assert.ok(items.some(x=>x.kind==='lab'));
  assert.equal(items.filter(x=>x.kind==='exam').length,exam.items.length);
  assert.ok(full.days.every(d=>!d.deadlines.length && !d.kinds.includes('task')));
  const labs=c=>JSON.parse(resource(release.base+'/labs/'+term+'/classes/'+c+'.json')).labs;
  const sampleLab=labs(group).find(l=>l.date===date);
  const sheet=JSON.stringify({term,issues:[],rows:[{course:sampleLab.course.name,project:sampleLab.project,
    date,periods:sampleLab.periods,location:sampleLab.location,teachers:sampleLab.teachers}]});
  const merged=await invoke('schedule view --scale term --term '+term+' --class '+group,
    {settings:{labs:{classes:[group]}}});
  assert.ok(merged.days.every(d=>d.items.every(i=>i.kind!=='lab')));
  assert.match((await invoke('schedule labprompt',{term,class:group})).text,/B240402/);
  let imported;
  await withMcp(env,async tool=>{
    const input=Buffer.from(sheet).toString('base64');
    const data={kind:'labs',term,previous:{}};
    const draft=await tool('schedule_import',{data,input});
    imported=draft.next;
    assert.deepEqual(draft.patch,imported);
    assert.equal(imported.labs.rows[0].start,sampleLab.start);
    assert.deepEqual((await tool('schedule_import',{data:{...data,previous:imported},input})).patch,{});
  });
  const sitting=items.find(x=>x.kind==='exam');
  const omitted=await invoke('schedule view --scale day --date '+sitting.date+' --class '+group,{
    settings:{
      examAttendance:{[term+':'+group]:{[sitting.attendanceKey]:false}},
      timetable:{[term]:{hidden:[full.practice[0].id],added:[]}}
    }
  });
  assert.equal(omitted.practice[0].skipped,true);
  assert.ok(omitted.days[0].items.every(e=>e.id!==sitting.id));
  const localArgs='schedule view --scale day --date '+date+' --class '+group;
  const local=await invoke(localArgs,{tasks});
  await assert.rejects(invoke(localArgs,{tasks:[tasks[0],tasks[0]]}),/重复/);
  await assert.rejects(invoke(localArgs,{tasks:[{title:'复习计网',eventDate:date}]}),/tasks.id/);
  assert.equal(local.scope,'local');
  assert.equal(local.coverage.tasks,'personal');
  assert.deepEqual(local.days[0].deadlines,[tasks[0]]);
  assert.equal(local.days[0].items.filter(x=>x.kind==='task').length,1);
  assert.ok(local.days[0].items.every(x=>x.kind!=='lab'));
  const confirmedLabs=await invoke(localArgs,{tasks,previous:imported});
  assert.equal(confirmedLabs.coverage.labs,'personal');
  const lab=confirmedLabs.days[0].items.find(x=>x.kind==='lab');
  const edited=await invoke(localArgs,{tasks,previous:imported,settings:{hiddenLayers:['task'],labs:{skip:[lab.id]}}});
  assert.ok(edited.days[0].items.every(x=>x.id!==lab.id && x.kind!=='task'));
  assert.ok(!edited.days[0].deadlines);
  const ideas=await invoke('task suggestions --term '+term+' --class '+group,{tasks});
  assert.ok(ideas.length<=3 && ideas.every(i=>i.eventDate && !i.due && !i.start && !i.id));
  const muted=await invoke('task suggestions --term '+term+' --class '+group,{
    tasks,settings:{labs:{off:[...new Set(items.filter(i=>i.kind==='lab').map(i=>i.sheet))]},
      examAttendance:{[term+':'+group]:Object.fromEntries(items.filter(i=>i.kind==='exam').map(i=>[i.attendanceKey,false]))}}
  });
  assert.deepEqual(muted,[]);
  const raw=record.exams;
  const source=raw.find((exam,i)=>raw.some((other,j)=>j!==i && other.date===exam.date));
  const {date:day,start,end,location,campus:site,course:{name,code}}=source;
  const slot={date:day,start,end,location,campus:site};
  const exams=view=>view.days.flatMap(d=>d.items.filter(e=>e.kind==='exam'));
  const weekArgs='schedule view --scale week --date '+day;
  const previous=await invoke('schedule manual',{term,previous:{},seat:{...slot,name,code}});
  const weeklyTasks=[
    {id:'due',title:'交作业',due:{date:day,time:1080}},
    {id:'done',title:'提交总结',due:{date:day},done:'2026-10-01T00:00:00Z'},
    {id:'planned',title:'图书馆自习',date:day,start:450},
    {id:'cancelled',title:'已取消',due:{date:day},deleted:true},
  ];
  const weekly={previous:{...previous,...imported},tasks:weeklyTasks,settings:{class:group,hiddenLayers:['task','exam']}};
  const hidden=await invoke(weekArgs,weekly);
  assert.deepEqual(exams(hidden),[]);
  assert.ok(hidden.days.every(d=>!('deadlines' in d)));
  const all=await invoke(weekArgs+' --all',weekly);
  assert.equal(all.coverage.exams,'mixed');
  const mine=exams(all).filter(e=>e.basis==='manual');
  assert.equal(mine.length,1);
  assert.equal(mine[0].course.code,code);
  assert.ok(!mine[0].attendanceKey && !mine[0].confirmedAt);
  assert.ok(exams(all).some(e=>e.basis==='class-reference'));
  assert.deepEqual(all.days.flatMap(d=>d.deadlines),weeklyTasks.slice(0,2));
  const changed=await invoke('schedule manual',{term,previous:{},seat:{...slot,name,code,location:'待核对'}});
  const pending=exams(await invoke(weekArgs,{previous:changed}))[0];
  assert.ok(pending.review?.revision && !pending.confirmedAt);
  const at='2026-12-16T04:00:00Z';
  const checked=await invoke('schedule review',{term,previous:changed,id:pending.id,choice:{at,slot,revision:pending.review.revision}});
  const confirmed=exams(await invoke(weekArgs,{previous:checked}))[0];
  assert.equal(confirmed.confirmedAt,at);
  assert.ok(!confirmed.review);
  const absent=await invoke('schedule attend',{previous,choices:{[mine[0].id]:{attend:false}}});
  assert.deepEqual(exams(await invoke(weekArgs+' --all',{previous:absent})),[]);
  const toFile='schedule export --term '+term;
  const unstamped=ics=>ics.replace(/^DTSTAMP:\d{8}T\d{6}Z/gm,'DTSTAMP');
  const delivered=await invoke(toFile,weekly);
  assert.equal(delivered.count,delivered.text.match(/BEGIN:VEVENT/g).length);
  assert.ok(delivered.text.split('\r\n').every(line=>Buffer.byteLength(line)<=75));
  assert.match(delivered.text,/RRULE:FREQ=WEEKLY/);
  assert.match(delivered.text,/EXDATE;TZID=Asia\/Shanghai/);
  assert.match(delivered.text,/ · 不上课/);
  assert.match(delivered.text,/SUMMARY:实验 · /);
  assert.match(delivered.text,/SUMMARY:图书馆自习/);
  assert.match(delivered.text,/SUMMARY:截止 · 交作业\r\nTRANSP:TRANSPARENT/);
  assert.doesNotMatch(delivered.text,/提交总结|已取消/);
  assert.ok(delivered.classReferences.length);
  assert.equal(delivered.classReferences.length,delivered.text.match(/DESCRIPTION:班级参考/g).length);
  assert.ok(!delivered.classReferences.find(x=>x.id===mine[0].id));
  assert.equal(unstamped(await invoke(toFile+' --raw',weekly)),unstamped(delivered.text));
  const alarms=await invoke(toFile+' --kinds tasks',{tasks:[{
    id:'alarms',title:'做笔记',note:'甲\r\nBEGIN:VEVENT',date,start:1439,remind:[0],due:{date,remind:[480]}
  }]});
  assert.equal(alarms.count,2);
  assert.equal(alarms.text.match(/\r\nBEGIN:VEVENT/g).length,2);
  assert.match(alarms.text,/TRIGGER:-PT0M/);
  assert.match(alarms.text,/TRIGGER:PT480M/);
  assert.match(alarms.text,/DTEND;TZID=Asia\/Shanghai:20261217T000000/);
  await assert.rejects(invoke(toFile+' --kinds tasks',{tasks:[{key:'lab:x',title:'实验报告',eventDate:date}]}),/tasks.id/);
  await assert.rejects(invoke(toFile+' --kinds suggestions'),/kinds/);
  await assert.rejects(invoke(toFile+' --kinds exams,exams'),/kinds/);
  const calendarOut=await invoke(toFile+' --kinds exams',{previous:changed});
  assert.equal(calendarOut.count,1);
  assert.deepEqual(calendarOut.classReferences,[]);
  assert.match(calendarOut.text,/SUMMARY:待核对 · 考试 · /);
  assert.match(calendarOut.text,/LOCATION:待核对/);
  assert.match(calendarOut.text,/TRIGGER:-PT60M/);
  assert.ok(calendarOut.text.includes('DTSTART;TZID=Asia/Shanghai:'+day.replaceAll('-','')+'T'+start.replace(':','')+'00'));
  assert.equal((await invoke(toFile+' --kinds exams',{previous:absent})).count,0);
  const selection=await invoke(toFile+' --class '+group+' --kinds exams,lessons',{previous:imported,settings:{
    labs:{skip:[lab.id]},examAttendance:{[term+':'+group]:{[sitting.attendanceKey]:false}},examReminders:[]}});
  const unfolded=selection.text.replaceAll('\r\n ','');
  assert.ok(!unfolded.includes('UID:'+lab.id+'@studev'));
  assert.ok(!selection.classReferences.some(x=>x.id===sitting.id));
  assert.equal(selection.classReferences.length,exam.items.length-1);
  assert.doesNotMatch(unfolded,/TRIGGER:-PT60M/);
  const morning=await invoke('schedule export --term 2026-2027-2 --kinds run',
    {settings:{run:{'2026-2027-2':{on:true,days:['2027-02-22'],adjust:0,
      window:{start:'2027-02-22',end:'2027-03-12',time:['06:15','07:00'],required:10}}}}});
  assert.equal(morning.count,1);
  assert.match(morning.text,/DTSTART;TZID=Asia\/Shanghai:20270222T061500/);
  assert.match(morning.text,/TRIGGER:-PT30M/);
  const examDay='schedule slots --from '+day+' --to '+day+' --minutes 60';
  const mixed=await invoke(examDay,weekly);
  assert.deepEqual(mixed.examBasis,{manual:1,imported:0,pendingReview:0,
    classReference:exams(all).filter(e=>e.date===day&&e.basis==='class-reference').length});
  assert.ok(mixed.examBasis.classReference>0);
  assert.match(mixed.note,/核对/);
  assert.equal((await invoke(examDay,{previous:changed})).examBasis.pendingReview,1);
  assert.equal((await invoke(examDay,{previous:checked})).examBasis.pendingReview,0);
  assert.deepEqual((await invoke(examDay,{previous:absent})).examBasis,
    {manual:0,imported:0,pendingReview:0,classReference:0});
  assert.deepEqual(requests,[]);
  const cloud=await invoke('schedule view --scale day --date '+date+' --cloud');
  assert.equal(cloud.scope,'cloud');
  assert.equal(cloud.revision,3);
  assert.deepEqual(cloud.days,local.days);
  await assert.rejects(invoke(localArgs+' --cloud',{tasks}),/cloud/);
  assert.deepEqual(requests,['/api/platform/auth/session','/api/platform/sync']);
  const slotDate='2027-01-09';
  const slots='schedule slots --from '+slotDate+' --to '+slotDate+' --minutes 60';
  const available=await invoke(slots+' --class '+group,{tasks});
  assert.equal(available.scope,'local');
  assert.equal(available.coverage.tasks,'personal');
  assert.ok(available.slots.length<=12);
  await assert.rejects(invoke(slots+' --task finished',{tasks}),/尚未完成/);
  await assert.rejects(invoke(slots+' --task missing',{tasks}),/没有找到/);
  await assert.rejects(invoke('schedule slots --from 2027-02-21 --to 2027-02-22 --minutes 60'),/学期/);
  await assert.rejects(invoke('schedule slots --from 2027-02-22 --to 2027-02-23 --minutes 841'),/840/);
  await withMcp(env,async(tool,tools)=>{
    for (const t of tools) assert.equal(t.annotations.readOnlyHint,true);
    assert.match(tools.find(t=>t.name==='schedule_view').inputSchema.properties.all.description,/隐藏/);
    assert.ok(!('raw' in tools.find(t=>t.name==='schedule_export').inputSchema.properties));
    await assert.rejects(tool('schedule_export',{term,path:'calendar.ics'}),/unknown argument/);
    const viaMcp=await tool('schedule_export',{term,data:weekly});
    assert.deepEqual({...viaMcp,text:unstamped(viaMcp.text)},{...delivered,text:unstamped(delivered.text)});
    const taskFile=await tool('schedule_export',{term,cloud:true,kinds:'tasks'});
    assert.equal(taskFile.count,2);
    assert.match(taskFile.text,/SUMMARY:截止 · 阅读/);
    assert.doesNotMatch(taskFile.text,/废弃|第一章|背单词/);
    assert.deepEqual(await tool('campus_guide',{}),reference);
    const dayHistory=await tool('campus_exams',{class:group,date:day,history:true});
    assert.deepEqual(dayHistory.history,history);
    assert.deepEqual(dayHistory.items,exam.items.filter(e=>e.date===day));
    const proposed=await tool('schedule_slots',{from:slotDate,to:slotDate,minutes:'60',cloud:true});
    assert.equal(proposed.scope,'cloud');
    assert.deepEqual(proposed.slots,available.slots);
    assert.deepEqual(proposed.coverage,available.coverage);
    // Keep the clock-sensitive integration check in the future even after this
    // release's teaching period ends. No public data is inferred for that date.
    const later=new Date(Date.now()+3*86400000).toISOString().slice(0,10);
    const window={from:later,to:later,minutes:'60',earliest:'08:00',latest:'09:00',
      data:{tasks:[{id:'move',title:'自习',date:later,start:480,due:{date:later,time:540}}],
        settings:{hiddenLayers:['task']}}};
    const occupied=await tool('schedule_slots',window);
    assert.equal(occupied.scope,'local');
    assert.equal(occupied.coverage.courses,'outside-coverage');
    assert.ok(occupied.note);
    assert.deepEqual(occupied.slots,[]);
    assert.deepEqual((await tool('schedule_slots',{...window,task:'move'})).slots,
      [{date:later,start:480,end:540,clashes:[],penalty:0}]);
    window.data.tasks[0].due.time=539;
    assert.deepEqual((await tool('schedule_slots',{...window,task:'move'})).slots,[]);
    const sample=JSON.parse(resource(release.base+'/teaching/'+term+'/classes/'+group+'.json')).meetings[0];
    const file={input:timetable(sample),data:{kind:'courses',previous:{},term}};
    const before=seen.length;
    const offline=await tool('schedule_import',file);
    assert.equal(offline.next.courses.rows[0].name,sample.course.name);
    assert.equal(seen.length,before);
    const bound=await tool('schedule_import',{...file,resolve:true});
    assert.equal(bound.unmatched,0);
    assert.equal(bound.patch.courses.rows[0].binding.group,sample.teaching_class.id);
    const plan=await tool('schedule_view',{scale:'term',term,data:{previous:bound.next}});
    assert.equal(plan.coverage.courses,'personal');
    assert.ok(plan.days.some(d=>d.items.some(i=>i.teachingClass===sample.teaching_class.id)));
    assert.deepEqual((await tool('schedule_view',{scale:'day',date,cloud:true})).days,local.days);
    const saved=tasks.filter(t=>!t.deleted);
    assert.deepEqual(await tool('task_list',{}),saved);
    assert.deepEqual(await tool('task_suggestions',{term,cloud:true}),ideas);
    assert.deepEqual(await tool('task_list',{}),saved);
    assert.deepEqual(await tool('task_list',{all:true}),tasks);
    const exported=['学年\t学期\t课程代码\t课程名称\t考试校区\t考试地点\t考试时间',
      ['2026-2027','1',code,name,site,location,day+'('+start+'-'+end+')'].join('\t')].join('\n');
    const draft=await tool('schedule_import',{data:{kind:'exams',previous:{},term},input:Buffer.from(exported).toString('base64')});
    snapshot={schedules:{[term]:{revision:7,plan:draft.next}},settings:{hiddenLayers:{value:['exam','task']}},tasks:weeklyTasks};
    const weeklyQuery={scale:'week',date:day,cloud:true,all:true};
    const noClass=await tool('schedule_view',weeklyQuery);
    assert.equal(noClass.class,null);
    assert.equal(noClass.revision,7);
    assert.equal(noClass.coverage.exams,'personal');
    assert.equal(noClass.coverage.tasks,'personal');
    assert.equal(noClass.coverage.labs,'outside-coverage');
    assert.deepEqual(exams(noClass).map(e=>[e.basis,e.course.code]),[['imported',code]]);
    assert.deepEqual(noClass.days.flatMap(d=>d.deadlines),weeklyTasks.slice(0,2));
    assert.deepEqual(exams(await tool('schedule_view',{...weeklyQuery,all:false})),[]);
    snapshot.schedules[term].plan=null;
    const onlyTasks=await tool('schedule_view',weeklyQuery);
    assert.equal(onlyTasks.coverage.exams,'outside-coverage');
    assert.deepEqual(onlyTasks.days.flatMap(d=>d.deadlines),weeklyTasks.slice(0,2));
    assert.deepEqual(await tool('task_suggestions',{term,cloud:true}),[]);
    delete snapshot.tasks;
    await assert.rejects(invoke(weekArgs+' --cloud'),/未能读取已同步待办/);
  });
});

test('authorized MCP writes reach the same weekly agenda as CLI and platform sync',async t=>{
  const {url}=await mirror(t);
  const {origin,cli,login,password,post}=await fixture(t,url);
  const term='2026-2027-1',date='2026-12-16',group='B240402';
  const member={studentId:'TEST100006',qq:'100006',realName:'测试成员',password};
  const {user}=await cli()('account register --stdin',member);
  const {accessToken}=await login(member.studentId,password);
  const me=cli(accessToken);
  const args='schedule view --scale week --date '+date+' --cloud --all';
  await cli('invalid-session')(args,undefined,/401/);
  const before=await me(args);
  assert.equal(before.coverage.exams,'outside-coverage');
  assert.equal(before.coverage.tasks,'personal');
  assert.deepEqual(before.days.flatMap(d=>d.deadlines),[]);
  const env={SystemRoot:process.env.SystemRoot,STUDEV_PLATFORM_URL:origin,
    STUDEV_PLATFORM_TOKEN:accessToken,STUDEV_CAMPUS_URL:url,
    STUDEV_MCP_TOOLS:'schedule_view,schedule_import,schedule_manual,schedule_update,schedule_export,task_list,task_suggestions,task_add,settings_update'};
  await withMcp(env,async(tool,tools)=>{
    const readOnly=name=>tools.find(x=>x.name===name).annotations.readOnlyHint;
    for (const name of ['schedule_view','schedule_manual','task_list','task_suggestions']) assert.equal(readOnly(name),true);
    for (const name of ['schedule_update','task_add','settings_update']) assert.equal(readOnly(name),false);
    const query={cloud:true,all:true,scale:'week',date};
    const seat={name:'测试口试',date,code:'',campus:'仙林',location:'教室',start:'18:30',end:'19:30'};
    const draft=await tool('schedule_manual',{data:{term,previous:{},seat}});
    assert.equal((await tool('schedule_view',query)).revision,0);
    const labs=await tool('schedule_import',{data:{kind:'labs',term,previous:draft},
      input:Buffer.from(JSON.stringify({term,issues:[],rows:[{course:'云计算',project:'上机',date,periods:[1,2],location:'实验楼'}]})).toString('base64')});
    const accepted=await tool('schedule_update',{term,revision:'0',data:labs.next});
    assert.deepEqual(accepted.plan.exams.added,[seat]);
    const task=await tool('task_add',{data:{title:' 交报告 ',parent:' ',due:{date,time:940}}});
    assert.equal(task.title,'交报告');
    assert.ok(!('parent' in task));
    const personal=await tool('schedule_view',query);
    const personalDay=personal.days.find(d=>d.date===date);
    assert.equal(personal.revision,1);
    assert.equal(personal.coverage.exams,'personal');
    assert.deepEqual(personalDay.items.filter(e=>e.kind==='exam').map(e=>e.basis),['manual']);
    assert.deepEqual(personalDay.deadlines,[task]);
    const ref=await tool('schedule_view',{...query,class:group});
    const lab=ref.days.flatMap(d=>d.items).find(e=>e.kind==='lab');
    const settings={class:group,hiddenLayers:['task','exam'],labs:{skip:[lab.id]},hints:{setAside:['lab:'+lab.id]}};
    await tool('settings_update',{data:settings});
    const updated=await tool('schedule_view',query);
    assert.equal(updated.coverage.exams,'mixed');
    assert.ok(updated.days.every(d=>d.items.every(i=>i.id!==lab.id)));
    assert.deepEqual(updated,await me(args));
    await tool('task_suggestions',{term,cloud:true});
    const selected={term,cloud:true,kinds:'tasks'};
    const exported=await tool('schedule_export',selected);
    assert.equal(exported.count,1);
    assert.match(exported.text,/SUMMARY:截止 · 交报告/);
    assert.deepEqual(await tool('task_list',{}),[task]);
    const synced=await post('sync',{client:'web',account:user.id,tasks:[],schedules:[{term}]},accessToken);
    assert.deepEqual(synced.tasks,[task]);
    assert.deepEqual(synced.schedules[term].plan,accepted.plan);
    for(const [key,value] of Object.entries(settings)) assert.deepEqual(synced.settings[key].value,value);
    const completed=await me('task finish --id '+task.id);
    assert.ok(completed.done);
    assert.deepEqual((await tool('schedule_view',query)).days.flatMap(d=>d.deadlines),[completed]);
    const choice={key:'lab:'+lab.id,title:'补充实验记录',eventDate:date,course:lab.course.name};
    await assert.rejects(tool('task_add',{data:choice}),/未知字段/);
    assert.deepEqual(await tool('task_list',{}),[completed]);
    const saved=await tool('task_add',{data:{title:choice.title}});
    assert.ok(!('due' in saved)&&!('date' in saved)&&!('start' in saved));
    assert.equal((await tool('schedule_export',selected)).count,0);
    assert.deepEqual((await tool('schedule_view',query)).days.flatMap(d=>d.deadlines),[completed]);
  });
});

test('accepting a current suggestion saves the task before retiring its exact source',async t=>{
  const {url}=await mirror(t);
  const {end:date,schedule:{teaching:term}}=calendar.terms.at(-1);
  if(date<=new Date(Date.now()+8*3600_000).toISOString().slice(0,10)) {
    return t.skip('This archived release has no future exams to suggest.');
  }
  let fault, writes=[];
  const {origin,cli,password,login,seen}=await fixture(t,url,body=>{
    const op=body.tasks.length?'task':body.settings?'settings':null;
    if(op)writes.push({op,body});
    return !op || op!==fault;
  });
  const member={studentId:'TEST100007',qq:'100007',realName:'测试成员',password};
  const {user}=await cli()('account register --stdin',member);
  const {accessToken}=await login(member.studentId,password);
  const me=cli(accessToken);
  const previousKeys=Array.from({length:200},(_,i)=>'lab:old-'+i);
  await me('settings update',{hints:{setAside:previousKeys,dragTold:true}});
  let previous={};
  for(const [n,name] of ['验收一','验收二'].entries()){
    const seat={name,code:'T'+n,date,campus:'仙林',location:'教室',start:(10+n)+':00',end:(11+n)+':00'};
    previous=await me('schedule manual',{term,previous,seat});
  }
  await me('schedule update --revision 0 --term '+term,previous);
  const list='task suggestions --term '+term+' --cloud';
  const [idea,later]=await me(list);
  assert.ok(idea.key.startsWith('exam:')&&later.key.startsWith('exam:'));
  const skipped=await me('schedule attend',{previous,choices:{[idea.key.slice('exam:'.length)]:{attend:false}}});
  await me('schedule update --revision 1 --term '+term,skipped);
  writes=[];
  await me('task add --term '+term+' --suggestionKey '+idea.key,{title:idea.title},/不可用/);
  assert.deepEqual(writes,[]);
  assert.deepEqual(await me(list),[later]);
  await me('schedule update --revision 2 --term '+term,previous);
  const pick={suggestionKey:idea.key,term,data:{title:'自定标题'}};
  const env={SystemRoot:process.env.SystemRoot,STUDEV_PLATFORM_URL:origin,
    STUDEV_PLATFORM_TOKEN:accessToken,STUDEV_CAMPUS_URL:url};
  for(const scope of ['task_add','task_add,task_suggestions','task_add,settings_update']){
    const count=seen.length;
    await withMcp({...env,STUDEV_MCP_TOOLS:scope},async(tool,tools,disabled)=>{
      const properties=tools.find(t=>t.name==='task_add').inputSchema.properties;
      assert.ok(!properties.suggestionKey&&!properties.term);
      await disabled('task_add',pick);
    });
    assert.equal(seen.length,count);
  }
  writes=[];
  await withMcp({...env,STUDEV_MCP_TOOLS:'task_add,task_suggestions,settings_update'},async(tool,tools)=>{
    assert.ok(tools.find(t=>t.name==='task_add').inputSchema.properties.suggestionKey);
    await assert.rejects(tool('task_add',{...pick,suggestionKey:'exam:unknown'}),/不可用/);
    await assert.rejects(tool('task_add',{...pick,term:calendar.terms[0].schedule.teaching}),/不可用/);
    assert.deepEqual(writes,[]);
    fault='task';
    await assert.rejects(tool('task_add',pick),/503/);
    assert.deepEqual(writes.map(w=>w.op),['task']);
    assert.deepEqual(await me('task list'),[]);
    assert.deepEqual(await me(list),[idea,later]);
    fault=undefined;
    writes=[];
    const saved=await tool('task_add',pick);
    assert.equal(saved.sourceRemembered,true);
    assert.equal(saved.task.course,idea.course);
    assert.equal(saved.task.title,pick.data.title);
    assert.ok(!('due' in saved.task)&&!('date' in saved.task)&&!('start' in saved.task));
    assert.deepEqual(writes.map(w=>w.op),['task','settings']);
    assert.ok(writes.every(w=>w.body.account===user.id));
    assert.deepEqual(writes[0].body.schedules,[{term}]);
    assert.deepEqual(writes[1].body.tasks,[]);
    assert.deepEqual((await me('settings show')).hints.value,{setAside:[...previousKeys.slice(1),idea.key],dragTold:true});
    assert.deepEqual(await me(list),[later]);
    await assert.rejects(tool('task_add',pick),/不可用/);
    assert.deepEqual(await me('task list'),[saved.task]);
  });
  writes=[];fault='settings';
  const partial=await me('task add --term '+term+' --suggestionKey '+later.key,{title:later.title});
  assert.equal(partial.sourceRemembered,false);
  assert.match(partial.warning,/待办已保存.*请勿重复/);
  assert.deepEqual(writes.map(w=>w.op),['task','settings']);
  assert.equal((await me('task list')).filter(t=>t.id===partial.task.id).length,1);
  assert.ok(!(await me('settings show')).hints.value.setAside.includes(later.key));
});
