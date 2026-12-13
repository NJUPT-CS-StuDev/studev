import {createServer} from 'node:http';
import assert from 'node:assert/strict';
// Synthetic values only, sent to this loopback server; not the production app.
const note='fixture-private-event-9b37a1', ll='12.345678,34.567891', place='仙林/南门';
const seen=[];
const srv=createServer((req,res)=>{seen.push(req.url);res.end('ok');});
await new Promise(r=>srv.listen(0,'127.0.0.1',r));
try {
 const base=new URL('http://127.0.0.1:'+srv.address().port+'/world/?embed=app');
 base.searchParams.set('place',place);
 const bothQuery=new URL(base);
 bothQuery.searchParams.set('note',note);bothQuery.searchParams.set('ll',ll);
 const bothFragment=new URL(base);
 bothFragment.hash=new URLSearchParams({note,ll}).toString();
 for(const url of [bothQuery,bothFragment,base]) await (await fetch(url)).text();
 const results=seen.map(raw=>{
  const u=new URL(raw,base);
  return {publicDestinationRetained:u.searchParams.get('place')===place,noteInHttp:u.searchParams.get('note')===note,coordinateInHttp:u.searchParams.get('ll')===ll};
 });
 assert.deepEqual(results,[
  {publicDestinationRetained:true,noteInHttp:true,coordinateInHttp:true},
  {publicDestinationRetained:true,noteInHttp:false,coordinateInHttp:false},
  {publicDestinationRetained:true,noteInHttp:false,coordinateInHttp:false}
 ]);
 console.log(JSON.stringify({query:results[0],fragmentHttpOnly:results[1],allowlistedPublicFieldsOnly:results[2],fragmentIsVisibleToClient:bothFragment.hash.includes(note),scope:'loopback transport only, not app behavior'}));
} finally {srv.close();}
