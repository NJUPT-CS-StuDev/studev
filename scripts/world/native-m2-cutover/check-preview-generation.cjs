const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const {createServer}=require('node:http'),{createHash}=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
assert.ok(process.argv[2], 'Usage: node check-preview-generation.cjs FROZEN_DIST');
const dist=path.resolve(process.argv[2]), prefix='/world/next/assets/', block='blocks/3_6.json';
const digest=b=>createHash('sha256').update(b).digest('hex');
const bytesA=fs.readFileSync(dist+prefix+block),bytesB=Buffer.concat([bytesA,Buffer.from('\n')]);
const manifestA=JSON.parse(fs.readFileSync(dist+prefix+'manifest.json')),manifestB=structuredClone(manifestA);
assert.equal(manifestA.chunks.find(x=>x.file===block).sha256,digest(bytesA));
Object.assign(manifestB.chunks.find(x=>x.file===block),{sha256:digest(bytesB),bytes:bytesB.length});
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json'};
let generation='A', requests=[];
const server=createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost'),p=url.pathname;
 const name=path.resolve(dist, '.'+(p.endsWith('/')?p+'index.html':p));
 if(!name.startsWith(dist+path.sep)){res.writeHead(404).end();return}
 let bytes;
 try {
   bytes=generation==='B'&&p===prefix+block?bytesB:generation==='B'&&p===prefix+'manifest.json'?JSON.stringify(manifestB):fs.readFileSync(name);
 }catch{res.writeHead(404).end();return}
 if(p===prefix+block||p===prefix+'manifest.json') requests.push([generation,p]);
 res.writeHead(200,{'content-type':mime[path.extname(name)]||'application/octet-stream','cache-control':'no-store'}).end(bytes);
});
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN || undefined,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try {
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const url='http://127.0.0.1:'+server.address().port+'/world/next/';
  const old=await browser.newPage({viewport:{width:480,height:270}}); await old.goto(url); await old.waitForSelector('[data-world-next][data-eye]');
  assert.equal(requests.filter(x=>x[1]===prefix+block).length,0);
  generation='B';
  await old.locator('[data-mode=overview]').click();
  await old.waitForFunction(()=>JSON.parse(document.querySelector('[data-world-next]').dataset.blocks).failed===1);
  for(let i=0;i<100&&requests.filter(x=>x[1]===prefix+block).length<3;i++) await new Promise(r=>setTimeout(r,100));
  await old.waitForFunction(()=>{const s=JSON.parse(document.querySelector("[data-world-next]").dataset.blocks);return s.pending===0&&s.failed===1});
  const oldStats=await old.locator('[data-world-next]').getAttribute('data-blocks');
  assert.equal(requests.filter(x=>x[1]===prefix+block).length,3);
  assert.equal(await old.locator('[data-status]').isVisible(),false);
  await old.close();
  const fresh=await browser.newPage({viewport:{width:480,height:270}});
  await fresh.goto(url); await fresh.waitForSelector('[data-world-next][data-eye]');
  await fresh.locator('[data-mode=overview]').click();
  await fresh.waitForFunction(n=>{const s=JSON.parse(document.querySelector('[data-world-next]').dataset.blocks);return s.loaded===n&&s.pending===0&&s.failed===0},JSON.parse(oldStats).loaded+1);
  console.log(JSON.stringify({block,changedBytes:bytesB.length-bytesA.length,old:JSON.parse(oldStats),fresh:JSON.parse(await fresh.locator('[data-world-next]').getAttribute('data-blocks')),requests,oldStatusVisible:false}));
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1;server.close()});
