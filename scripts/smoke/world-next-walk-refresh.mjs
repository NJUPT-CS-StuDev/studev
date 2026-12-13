import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {serveWorld} from './world-origin.mjs';

const {WORLD_NEXT_PRE_INTERP:raw,WORLD_NEXT_DIST:next,WORLD_NEXT_EVIDENCE:out,CHROME_BIN}=process.env;
assert.ok(raw&&next&&out&&CHROME_BIN);
const published='cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be';
const digest=b=>createHash('sha256').update(b).digest('hex');
await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:CHROME_BIN,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const results=[];
try{
  for(const hz of [120,144])for(const [label,dist] of [['fixed-only',raw],['interpolated',next]]){
    const manifest=await readFile(join(dist,'world/next/assets/manifest.json'));
    assert.equal(digest(manifest),published);
    const site=await serveWorld(dist,'edgeone.json');
    const page=await browser.newPage({viewport:{width:360,height:240},serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error'&&m.text().startsWith('World preview'))errors.push(m.text());});
    await page.route('**/*',r=>new URL(r.request().url()).origin===site.origin?r.continue():r.abort());
    try{
      // Keep the real animation and renderer. Only substitute the time passed
      // into RAF callbacks; all callbacks from one native frame share one time.
      await page.addInitScript(()=>{
        const real=window.requestAnimationFrame.bind(window);
        let last, synthetic, index=0;
        window.requestAnimationFrame=cb=>real(t=>{
          if(last!==t){
            synthetic=window.walkReplayHz && last!==undefined ? synthetic+1000/window.walkReplayHz : t;
            last=t;
            index++;
            window.walkReplayFrame=index;
          }
          cb(synthetic);
        });
      });
      assert.equal((await page.goto(site.origin+'/world/next/?start=south-gate&backend=webgl2',{waitUntil:'domcontentloaded'})).status(),200);
      const root=page.locator('[data-world-next][data-backend=webgl2]');
      await root.waitFor({timeout:90000});
      await root.locator('canvas').focus();
      await page.evaluate(hz=>{
        window.walkReplayHz=hz;
        const root=document.querySelector('[data-world-next]');
        window.walkPoseSamples=[];
        new MutationObserver(()=>{
          const [x,y,z]=root.dataset.eye.split(',').map(Number);
          window.walkPoseSamples.push({frame:window.walkReplayFrame,x,y,z});
        }).observe(root,{attributes:true,attributeFilter:['data-eye']});
      },hz);
      await page.keyboard.down('w');
      try{
        await page.waitForFunction(()=>window.walkPoseSamples.length>=36,null,{timeout:90000});
      }finally{await page.keyboard.up('w');}
      const positions=await page.evaluate(()=>window.walkPoseSamples.slice(6,35));
      assert.equal(positions.length,29);
      assert.ok(positions.slice(1).every((p,i)=>p.frame===positions[i].frame+1),'must sample consecutive draw poses');
      const deltas=positions.slice(1).map((p,i)=>positions[i].z-p.z);
      const expected=2.6/hz;
      const stationary=deltas.filter(v=>Math.abs(v)<.00015).length;
      const maxError=Math.max(...deltas.map(v=>Math.abs(v-expected)));
      if(label==='fixed-only'){
        assert.ok(stationary>=12,'control must exhibit the high-refresh plateau');
        assert.ok(Math.max(...deltas)>.04,'control must exhibit full-tick jumps');
      }else{
        assert.equal(stationary,0);
        assert.ok(maxError<.00020,'interpolated motion must be uniform in this straight, flat probe');
      }
      assert.deepEqual(errors,[]);
      results.push({hz,label,positions,deltas,stationary,maxError,expected,errors});
      await writeFile(join(out,'receipt.json'),JSON.stringify({manifest:published,mode:'synthetic RAF cadence with real draws; not display FPS',results},null,2)+'\n');
      console.log(JSON.stringify({hz,label,stationary,maxError,min:Math.min(...deltas),max:Math.max(...deltas)}));
    }finally{await page.close();await site.close();}
  }
}finally{await browser.close();}
