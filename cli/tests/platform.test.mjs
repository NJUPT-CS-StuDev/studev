// Real CLI requests to the application's own routes, backed by the same disposable
// store as the platform tests. Never contacts an online account or cloud storage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createPlatformHandler } from '../../server/app.mjs';
import { memoryBlob, memoryGateway, testEnvironment } from '../../server/tests/fixtures.mjs';
import { totpCode } from '../../server/totp.mjs';

const exe = fileURLToPath(new URL('../target/' + (process.env.PROFILE || 'debug') + '/studev' +
  (process.platform === 'win32' ? '.exe' : ''),import.meta.url));
const term = '2026-2027-1';

async function fixture(t) {
  const {env,password} = await testEnvironment();
  let clock = 1_800_000_000_000;
  const store = memoryBlob(), gateway = memoryGateway(), seen = [];
  const handle = createPlatformHandler({ getStore: () => store, getGateway: () => gateway, now: () => clock });
  const server = createServer(async (req,res) => {
    const buffers=[];
    for await (const chunk of req) buffers.push(chunk);
    const headers = new Headers(req.headers);
    headers.delete('host');
    const request = new Request('https://studev.test'+req.url, {headers,method:req.method,
      ...(buffers.length ? {body:Buffer.concat(buffers)} : {})});
    seen.push([req.url, headers.has('authorization')]);
    const pending=[];
    const reply=await handle({request,env,eo:{clientIp:'fixture'},waitUntil:p=>pending.push(p)});
    await Promise.all(pending);
    res.writeHead(reply.status,Object.fromEntries(reply.headers));
    res.end(Buffer.from(await reply.arrayBuffer()));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(r=>server.close(r)));
  const origin='http://127.0.0.1:'+server.address().port;
  const cli=(token='')=> async (args,body,denied)=>{
    const childEnv={STUDEV_PLATFORM_URL:origin};
    for(const key of ['HOME','SystemRoot','LOCALAPPDATA','USERPROFILE','TEMP','TMP','PATH'])if(process.env[key])childEnv[key]=process.env[key];
    if(token)childEnv.STUDEV_PLATFORM_TOKEN=token;
    const {out,err,code}=await new Promise(resolve=>{
      const child=execFile(exe,[...args.split(' '),...(body===undefined ? [] :
        args.endsWith('--stdin') ? [] : ['--data','-'])],{timeout:15000,env:childEnv,encoding:'utf8'},(e,out,err)=>resolve({out,err,code:e?.code??0}));
      child.stdin.on('error',()=>{});
      child.stdin.end(body===undefined?'':JSON.stringify(body));
    });
    if(denied){assert.notEqual(code,0,args); assert.match(err,denied);assert.equal(out,'');return;}
    assert.equal(code,0,args+' '+err);
    assert.doesNotMatch(out,/"(?:refreshToken|accessToken|csrfToken|receiptToken)"\s*:/);
    return JSON.parse(out);
  };
  async function post(path,data,token){
    const res=await fetch(origin+'/api/platform/'+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(data)});
    const result=await res.json();
    assert.ok(res.ok,path+' '+result.error?.code);
    return result;
  }
  const login=(id,pw,totp)=>post('auth/login',{studentId:id,password:pw,totp,deviceName:'CLI test',deviceId:randomUUID()});
  return {cli,post,login,password,seen,advance:ms=>{clock+=ms;},owner:async()=>{
    const id=env.PLATFORM_OWNER_STUDENT_ID;
    let session=await login(id,password);
    const ownerPassword=password+'-new';
    await post('auth/password',{currentPassword:password,newPassword:ownerPassword},session.accessToken);
    session=await login(id,ownerPassword);
    const token=session.accessToken;
    const {secret}=await post('auth/totp/setup',{password:ownerPassword},token);
    const factor=()=>{clock+=30000;return totpCode(secret,Math.floor(clock/30000))};
    await post('auth/totp/confirm',{code:factor()},token);
    const {user}=await cli(token)('account show');
    await post('auth/profile',{studentId:id,realName:'测试站长',revision:user.revision},token);
    return {token,factor};
  }};
}

const data = (qq,password)=>({qq,password,studentId:'TEST'+qq,realName:'测试成员'});

test('guest, scoped staff, site management and students use exactly the platform decisions',async t=>{
  const {cli,post,login,password,owner,seen}=await fixture(t);
  const guest=cli('deliberately-invalid');
  assert.ok((await guest('organization list')).items.length);
  await guest('organization roster');
  assert.ok(seen.every(([,auth])=>!auth));
  await guest('account show',undefined,/401/);
  const {token,factor}=await owner(), site=cli(token);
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
  const first={exams:{rows:[],added:[exam]}};
  const result=await me('schedule update'+args+' --revision 0',first);
  assert.equal(result.revision,1);
  assert.equal((await me('sync status'+args)).activity.client,'cli');
  const next={exams:{rows:[],added:[{...exam,location:'教2-403'}]}};
  await post('sync',{account:user.id,client:'android',tasks:[],schedules:[{term,revision:1,changes:next}]},token);
  const stale=await me('schedule update'+args+' --revision 1',first);
  assert.deepEqual(stale.conflicts,['exams']);
  await me('schedule clear'+args+' --revision 1',undefined,/SCHEDULE_CHANGED/);
  assert.deepEqual((await me('schedule show'+args)).plan,next);
  assert.equal((await me('schedule show --term 2026-2027-2')).plan,null);
  const task=await me('task add',{title:'交报告',due:{date:'2027-01-04'}});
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
