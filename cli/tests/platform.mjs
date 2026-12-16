// Real CLI requests to the application's own routes, backed by the same disposable
// store as the platform tests. Never contacts an online account or cloud storage.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createPlatformHandler } from '../../server/app.mjs';
import { memoryBlob, memoryGateway, testEnvironment } from '../../server/tests/fixtures.mjs';
import { totpCode } from '../../server/totp.mjs';

export const exe = fileURLToPath(new URL('../target/' + (process.env.PROFILE || 'debug') + '/studev' +
  (process.platform === 'win32' ? '.exe' : ''),import.meta.url));

export async function fixture(t, campus, onSync) {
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
    if (req.url==='/api/platform/sync' && onSync?.(JSON.parse(Buffer.concat(buffers)))===false) {
      return res.writeHead(503).end(JSON.stringify({error:{code:'OFFLINE'}}));
    }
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
    if (campus) childEnv.STUDEV_CAMPUS_URL=campus;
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
  return {cli,post,login,password,seen,origin,advance:ms=>{clock+=ms;},owner:async()=>{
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

export async function withMcp(env,run) {
  const child=spawn(exe,['mcp','stdio'],{env,timeout:60000});
  const closed=once(child,'close');
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  let seq=0;
  async function rpc(method,params,disabled=false){
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++seq,method,params})+'\n');
    const {result,error}=JSON.parse((await lines.next()).value);
    if(disabled) {
      assert.equal(error?.code,-32602);
      assert.match(error.message,/disabled/);
      assert.equal(result,undefined);
      return;
    }
    assert.ok(result && !result.isError,result?.content?.[0]?.text?.slice(0,220));
    return result;
  }
  async function tool(name,args){
    const result=await rpc('tools/call',{name,arguments:args});
    return JSON.parse(result.content[0].text);
  }
  try {
    await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}});
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
    const {tools}=await rpc('tools/list',{});
    if(env.STUDEV_MCP_TOOLS)assert.deepEqual(tools.map(t=>t.name).sort(),env.STUDEV_MCP_TOOLS.split(',').sort());
    await run(tool,tools,(name,args={})=>rpc('tools/call',{name,arguments:args},true));
  } finally {
    child.stdin.end();
    assert.equal((await closed)[0],0);
  }
}
