import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createAiService } from '../../server/ai.mjs';
import product from '../../product.json' with { type:'json' };
import { exe, fixture, withMcp } from './platform.mjs';

const term = '2026-2027-1';
const data = (qq,password)=>({qq,password,studentId:'TEST'+qq,realName:'测试成员'});

test('guest, scoped staff, site management and students use exactly the platform decisions',async t=>{
  const {cli,post,login,password,owner,seen,origin}=await fixture(t);
  const guest=cli('deliberately-invalid');
  assert.ok((await guest('organization list')).items.length);
  await guest('organization roster');
  assert.equal((await guest('account config')).registrationEnabled,true);
  assert.ok(seen.every(([,auth])=>!auth));
  await guest('account show',undefined,/401/);
  const {token,factor}=await owner(), site=cli(token);
  const withSession={SystemRoot:process.env.SystemRoot,STUDEV_PLATFORM_URL:origin,STUDEV_PLATFORM_TOKEN:token};
  const beforeCalls=seen.length;
  await withMcp(withSession,async(tool,tools,disabled)=>{
    for(const [name,args] of [
      ['task_list'],['task_add',{data:{title:'不会写入'}}],['task_suggestions',{cloud:true}],
      ['schedule_view',{cloud:true,scale:'week'}],
      ['schedule_export',{cloud:true}],
      ['schedule_slots',{cloud:true,from:'2027-01-08',to:'2027-01-08',minutes:'60'}],
      ['collection_download'],['admin_users'],['ai_ask',{question:'不应消耗额度'}],
    ]) {
      assert.ok(!tools.some(t=>t.name===name));
      await disabled(name,args);
    }
    assert.equal(seen.length,beforeCalls);
    assert.equal((await tool('account_config',{})).registrationEnabled,true);
    assert.deepEqual(seen.at(-1),['/api/platform/auth/config',false]);
  });
  assert.equal((await site('account show')).user.role,'owner');
  assert.ok(Array.isArray((await site('admin audit')).items));
  const {organization}=await site('organization save',{name:'测试组织'});
  await site('organization delete --id '+organization.id);
  const staff=data('100002',password);
  const {user}=await cli()('account register --stdin',staff);
  const before=cli((await login(staff.studentId,password)).accessToken);
  await before('admin users',undefined,/403/);
  const change={role:'admin',revision:user.revision,memberships:[{organizationId:'student-development/operations',title:'部长'}]};
  await site('admin update --id '+user.id,change,/MFA_REQUIRED/);
  await post('admin/users/'+user.id,{...change,totp:factor()},token);
  await before('account show',undefined,/401/);
  const admin=cli((await login(staff.studentId,password)).accessToken);
  assert.equal((await admin('account show')).user.role,'admin');
  await admin('admin users');
  await admin('admin audit',undefined,/403/);
  const collection={name:'测试收集',issuerOrganizationId:'student-development/operations',issuerTitle:'部长',status:'published',
    visibility:'members',targetMode:'open',term,rounds:[{id:'main',label:'填写',fields:[{id:'note',type:'text',label:'留言'}]}]};
  const {item}=await admin('collection create',collection);
  assert.ok(item.canManage);
  await admin('collection create',{...collection,issuerOrganizationId:'student-development/media'},/403/);
  const member=data('100003',password);
  await cli()('account register --stdin',member);
  const student=cli((await login(member.studentId,password)).accessToken);
  await student('collection people',undefined,/403/);
  const params=' --id '+item.id+' --round main';
  const form={answers:{note:'收到'},attemptId:randomUUID()};
  const {submission}=await student('collection submit'+params,form);
  assert.equal(submission.studentId,member.studentId);
  assert.equal((await student('collection mine')).items.length,1);
  assert.ok((await admin('collection csv'+params)).csv.includes(member.studentId));
  await student('collection csv'+params,undefined,/403/);
  const selection={submissionIds:[submission.id]};
  assert.deepEqual((await admin('collection files'+params,selection)).files,[]);
  await student('collection files'+params,selection,/403/);
  const missing={attachments:[{id:'missing',submissionId:submission.id,revision:submission.revision}]};
  await student('collection download'+params,missing,/403/);
  await admin('collection download'+params,missing,/EXPORT_CHANGED.*409/);
  await admin('collection files'+params,missing,/未知字段|缺少/);
  await admin('collection download'+params,selection,/未知字段|缺少/);
  await admin('collection progress'+params);
});

test('schedule conflicts, other terms and task changes round-trip across clients',async t=>{
  const {cli,post,login,password}=await fixture(t);
  const member=data('100002',password);
  const {user}=await cli()('account register --stdin',member);
  const {accessToken:token}=await login(member.studentId,password);
  const me=cli(token);
  const args=' --term '+term;
  const exam={name:'口试',code:'',campus:'',date:'2027-01-05',start:'08:00',end:'10:00',location:''};
  const first=await me('schedule manual',{previous:{},term,seat:exam});
  assert.deepEqual(await me('schedule forget',{previous:first}),first);
  const preview=await me('schedule project',{previous:first});
  assert.equal(preview.exams.length,1);
  const skipped=await me('schedule attend',{previous:first,choices:{[preview.exams[0].id]:{attend:false}}});
  assert.equal((await me('schedule project',{previous:skipped})).exams[0].skipped,true);
  await me('schedule project',{personal:first.exams},/previous/);
  assert.equal((await me('schedule show'+args)).plan,null);
  const result=await me('schedule update'+args+' --revision 0',first);
  assert.equal(result.revision,1);
  assert.equal((await me('sync status'+args)).activity.client,'cli');
  const next={exams:{rows:[],added:[{...exam,location:'教2-403'}]}};
  await post('sync',{account:user.id,client:'android',tasks:[],schedules:[{term,revision:1,changes:next}]},token);
  await me('schedule update'+args+' --revision 1',first,/SCHEDULE_CONFLICT.*exams.*2/);
  assert.deepEqual((await me('sync status --year 2026-2027')).scheduleRevisions,{[term]:2,'2026-2027-2':0});
  await me('schedule clear'+args+' --revision 1',undefined,/SCHEDULE_CHANGED/);
  assert.deepEqual((await me('schedule show'+args)).plan,next);
  assert.equal((await me('schedule show --term 2026-2027-2')).plan,null);
  const layers=['lab','exam','run','task','class'];
  await me('settings update',{layers:['run','run']},/至少需要/);
  await me('settings update',{layers:['run','run','exam','task','class']},/图层/);
  await me('settings update',{events:{example:{avoid:'ignore'}}},/must/);
  await me('settings update',{events:{example:{layer:1e15}}},/范围/);
  await me('settings update',{examAttendance:{[term]:{exam:'false'}}},/boolean/);
  await me('settings update',{layers,hiddenLayers:['class'],run:{[term]:{on:true,adjust:-1,days:['2026-09-15']}}});
  const spring='2026-2027-2', window={start:'2027-02-22',end:'2027-03-15',required:5,time:['06:15','07:30']};
  await me('settings update',{run:{[spring]:{on:true,adjust:1,days:[],window}}});
  const settings=await me('settings show');
  assert.deepEqual(settings.layers.value,layers);
  assert.deepEqual(settings.hiddenLayers.value,['class']);
  assert.equal(settings.run.value[term].adjust,-1);
  assert.deepEqual(settings.run.value[spring].window,window);
  assert.deepEqual(await me('task list'),[]);
  await me('task add',{title:'提醒',deleted:true},/未知字段/);
  await me('task add',{title:'复习计网',eventDate:'2027-01-04'},/未知字段/);
  assert.deepEqual(await me('task list'),[]);
  const task=await me('task add',{title:'交报告',due:{date:'2027-01-04'},order:1});
  const cleared=await me('task update --id '+task.id,{order:null,due:null});
  assert.ok(!('order' in cleared) && !('due' in cleared));
  const finished=await me('task finish --id '+task.id);
  assert.ok(finished.done);
  assert.equal((await post('sync',{client:'web',tasks:[]},token)).tasks[0].done,finished.done);
  await me('task delete --id '+task.id);
  assert.deepEqual(await me('task list'),[]);
  assert.equal((await me('task list --all'))[0].deleted,true);
  await me('schedule clear'+args+' --revision 2');
  assert.equal((await me('schedule show'+args)).plan,null);
  await me('account logout');
  await me('account show',undefined,/401/);
});

test('single-turn StuDev AI uses only the supplied question, once, even on an interrupted answer',async t=>{
  const calls=[], prompts=[], quotas=[];
  let mode='ok';
  const frame=choice=>'data: '+JSON.stringify({choices:[choice]})+'\n\n';
  const service=createAiService({
    identity:{async authenticate(request){
      if(request.headers.get('authorization')!=='Bearer loopback')
        throw Object.assign(new Error(),{code:'TOKEN_INVALID',status:401});
      return {user:{id:'test-identity',realName:'测试用户'}};
    }},
    repo:{async throttle(kind) {
      if(kind==='ai-day'){
        quotas.push(mode);
        if(mode==='limited')throw Object.assign(new Error(),{status:429});
      }
    }},
    env:{MAKERS_MODELS_KEY:'fixture-only'},
    fetcher:async(_,init)=>{
      prompts.push(JSON.parse(init.body));
      const partial=frame({delta:{content:'已收到'}});
      const tool=frame({delta:{tool_calls:[{index:0,id:'test',function:{name:'add_task',arguments:'{}'}}]}})+
        frame({delta:{},finish_reason:'tool_calls'});
      const finish=mode==='tool'?tool:mode==='cut'?'':frame({delta:{content:'。'},finish_reason:'stop'});
      return new Response(partial+finish+'data: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
    },
  });
  const image=Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64');
  const avatar='/api/platform/members/'+randomUUID()+'/avatar';
  const server=createServer(async(req,res)=>{
    if(req.url===avatar) {
      assert.equal(req.headers.authorization,undefined);
      return res.writeHead(200,{'content-type':'image/gif'}).end(image);
    }
    assert.equal(req.url,'/api/platform/ai');
    assert.equal(req.headers.accept,'text/event-stream');
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=Buffer.concat(chunks);
    calls.push(JSON.parse(body));
    const request=new Request('https://studev.test'+req.url,{method:req.method,headers:req.headers,body});
    try {
      const answer=await service({request},req.url);
      res.writeHead(answer.status,Object.fromEntries(answer.headers));
      const raw=Buffer.from(await answer.arrayBuffer());
      res.end(mode==='truncated'?raw.subarray(0,raw.length-1):raw);
    } catch(error) {
      res.writeHead(error.status||500).end(JSON.stringify({error:{code:error.code}}));
    }
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const env={SystemRoot:process.env.SystemRoot,STUDEV_PLATFORM_URL:'http://127.0.0.1:'+server.address().port,
    STUDEV_PLATFORM_TOKEN:'loopback'};
  const invoke=(args,stdin='',token='loopback')=>new Promise((resolve,reject)=>{
    const child=execFile(exe,args,{timeout:8000,env:{...env,STUDEV_PLATFORM_TOKEN:token}},(error,out,err)=>{
      if(error){assert.equal(out,'');reject(new Error(err));}
      else resolve(JSON.parse(out));
    });
    child.stdin.on('error',()=>{});child.stdin.end(stdin);
  });
  assert.deepEqual(await invoke(['member','avatar','--id',avatar.split('/')[4]]),
    {type:'image/gif',size:image.length,base64:image.toString('base64')});
  const ask=['ai','ask'];
  await assert.rejects(invoke(ask,'  '),/请输入问题/);
  await assert.rejects(invoke(ask,'a'.repeat(40001)),/40000/);
  assert.equal(calls.length,0);
  await assert.rejects(invoke(ask,'拒绝访问','invalid'),/TOKEN_INVALID.*401/);
  assert.equal(calls.length,1);
  assert.deepEqual(quotas,[]);
  const reply={answer:'已收到。'};
  assert.deepEqual(await invoke([...ask,'什么是 TCP？']),reply);
  assert.deepEqual(await invoke(ask,'\ufeff第一行\n第二行\n'),reply);
  assert.deepEqual(await invoke([...ask,'-'],'标准输入'),reply);
  await withMcp({...env,STUDEV_MCP_TOOLS:'ai_ask'},async(tool,tools,disabled)=>{
    assert.equal(tools[0].annotations.readOnlyHint,false);
    await disabled('task_add',{data:{title:'不可写入'}});
    await assert.rejects(tool('ai_ask',{question:'拒绝额外参数',tools:['task_add']}),/unknown argument/);
    assert.deepEqual(await tool('ai_ask',{question:'询问'}),reply);
  });
  assert.equal(calls.length,5);
  for(const [i,question] of ['什么是 TCP？','第一行\n第二行','标准输入','询问'].entries()) {
    assert.deepEqual(calls[i+1],{messages:[{role:'user',content:question}],
      situation:{week:null,class:null,memory:null,campus:product.campus.id},last:true,toolNames:[]});
    assert.equal(prompts[i].tools,undefined);
    assert.deepEqual(prompts[i].messages.slice(1),calls[i+1].messages);
    assert.doesNotMatch(JSON.stringify(prompts[i]),/loopback|test-identity|测试用户/);
  }
  for(mode of ['cut','tool','truncated','limited']) {
    const count=calls.length;
    await assert.rejects(invoke(ask,'请回答'),mode==='limited'?/AI_DAILY.*429/:/完整回答/);
    assert.equal(calls.length,count+1);
  }
  assert.deepEqual(quotas,['ok','ok','ok','ok','cut','tool','truncated','limited']);
  assert.equal(prompts.length,7);
});

test('system vault on an isolated loopback origin, parallel rotation and explicit sign-out',
  {skip:process.platform!=='win32'},async t=>{
  const {cli,password,advance,seen}=await fixture(t);
  const member=data('100002',password);
  const me=cli();
  await me('account register --stdin',member);
  await me('account login --stdin',{studentId:member.studentId,password});
  try{
    assert.equal((await me('account show')).user.studentId,member.studentId);
    advance(601_000);
    await Promise.all([me('account devices'),me('account show'),me('collection mine')]);
    assert.equal(seen.filter(([path])=>path.endsWith('/auth/refresh')).length,1);
  }finally{await me('account logout');}
  await me('account show',undefined,/login/);
});
