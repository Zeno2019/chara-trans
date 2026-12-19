'use strict';
const G=require('./guard.js'),{service}=require('./server.cjs');
const {assert,entry,card,png,readPNG,v2,v3}=require('./fixture.cjs');
const json=x=>Buffer.from(JSON.stringify(x));
const plan=x=>G.plan(G.read(x instanceof Buffer?x:json(x)));
const ok=rows=>({finish_reason:'stop',content:JSON.stringify(rows)});
const mock=async rows=>ok(rows.map(s=>'译文'.repeat(Math.ceil(s.length/4))+(s.match(/\d+/g)||[]).join(' ')));
async function complete(p,request=mock){
 const a=new Map(),r=await G.run(p,a,request);
 assert.equal(r.failed,0);return Buffer.from(G.exportCard(p,a))
}
async function main(){
 const dual=png([['chara',v2],['ccv3',v3]]);
 const output=readPNG(await complete(plan(dual))),orig=readPNG(dual);
 assert.equal(output.plain,orig.plain);
 for(const k of ['chara','ccv3']){
  const d=output.cards[k].data,old=orig.cards[k].data;
  for(const f of ['extensions','system_prompt','post_history_instructions','creator_notes','group_only_greetings','assets','name'])assert.deepEqual(d[f],old[f]);
  assert.deepEqual(G.macros(d.description),G.macros(old.description));
  const e=d.character_book.entries[0];
  assert.ok(e.keys.length>2&&e.secondary_keys.length>1);
  assert.deepEqual(e.keys.slice(0,2),['Moon','River']);assert.equal(e.secondary_keys[0],'Night')
 }
 for(const [k,v] of [['chara',v2],['ccv3',v3]])assert.deepEqual(Object.keys(readPNG(await complete(plan(png([[k,v]])))).cards),[k]);
 const corrupt=Buffer.from(dual);corrupt[30]^=1;assert.throws(()=>plan(corrupt));
 assert.throws(()=>plan(Buffer.from('{"description":"A","description":"B"}')));
 const protectedText=['{{foo::{{user}}}} {{char}}','\x60\x60\x60js\nalert(1)\n\x60\x60\x60','<script>fetch("https://example.invalid")</script>','<style>body{}</style>','\${variable} $name %var% <START> /abc+/gi','\x60alert(1)\x60 [[value]]','let bad = "bad";','{{setvar::a::b}}'];
 const test=card(2);test.data.description='Hello\n'+protectedText.join('\n');test.data.character_book.entries.push({keys:['/time/i','{{x}}','^a$'],secondary_keys:['bar'],use_regex:true,content:'[Hello]'});
 const out=JSON.parse(await complete(plan(test),async rows=>{
  assert.ok(!rows.some(s=>/variable|alert|script|fetch|bad|user|style/.test(s)));return mock(rows)
 }));
 assert.ok(out.data.description.endsWith(protectedText.join('\n')));
 const extra=out.data.character_book.entries[1];assert.deepEqual(extra.keys,['/time/i','{{x}}','^a$']);assert.deepEqual(extra.secondary_keys,['bar']);assert.notEqual(extra.content,'[Hello]');
 const big=card(3);big.data.character_book.entries=Array.from({length:37},(_,i)=>entry(i));
 big.data.description='The cat sleeps. '.repeat(6000);big.data.character_book.entries[9].content='The dog sleeps. '.repeat(6000);
 const p=plan(big),a=new Map();let count=0,max=0;
 await G.run(p,a,async rows=>{count++;max=Math.max(max,json(rows).length);return mock(rows)},()=>{},()=>count>=4);
 assert.throws(()=>G.exportCard(p,a));assert.ok(a.size&&a.size<p.jobs.length);
 const b=new Map(JSON.parse(JSON.stringify([...a])));let remaining=0;
 await G.run(p,b,async rows=>{remaining+=rows.length;max=Math.max(max,json(rows).length);return mock(rows)});
 assert.equal(remaining,p.jobs.length-a.size);assert.ok(max<=2400);
 const bigOut=JSON.parse(Buffer.from(G.exportCard(p,b)));
 assert.equal(bigOut.data.character_book.entries.length,37);
 assert.ok(bigOut.data.character_book.entries.every(e=>e.content!==entry().content));
 console.log('mock dual + single PNG, CRC, scope, protection, 37 entries, resume OK',{jobs:p.jobs.length,max});
 const q=plan({entries:[{keys:['Primary'],secondary_keys:['Secondary'],content:'Hello world'}]});
 for(const fault of ['length','error','missing','macro','empty','echo','short']){
  const answers=new Map();let calls=0;
  await assert.rejects(G.run(q,answers,async rows=>{
   if(!rows.includes('Secondary'))return mock(rows);calls++;
   if(fault==='length')return {finish_reason:'length',content:'["切断"]'};
   if(fault==='error')throw Error();
   if(fault==='missing')return ok([]);
   return ok(rows.map(r=>r==='Secondary'?({macro:'中文{{x}}',empty:'',echo:r,short:'错误'})[fault]:'中文'))
  }));
  assert.equal(calls,fault==='error'?1:5);assert.throws(()=>G.exportCard(q,answers));
  const left=q.jobs.length-answers.size;let sent=0;
  await G.run(q,answers,async rows=>{sent+=rows.length;return mock(rows)});assert.equal(left,sent);
  assert.ok(JSON.parse(Buffer.from(G.exportCard(q,answers))).entries[0].secondary_keys.length===2)
 }
 assert.ok(!G.valid('There are a great many words missing from the translated end.','一'));
 const srv=service();await new Promise(r=>srv.listen(0,'127.0.0.1',r));
 try{
  const url='http://127.0.0.1:'+srv.address().port;
  for(const route of ['/server.cjs','/upstream/index.html','/v1/models','/translate?test','/start','/private'])assert.equal((await fetch(url+route)).status,403);
  for(const origin of [undefined,'null','https://example.invalid','http://127.0.0.1:8081'])assert.equal((await fetch(url+'/translate',{method:'POST',headers:{origin,'sec-fetch-site':'same-origin','x-chara':'1','content-type':'application/json'},body:'{}'})).status,403);
  assert.match((await fetch(url)).headers.get('content-security-policy'),/connect-src 'self'/);
 }finally{srv.close()}
 console.log('mock faults, retry, origin, routes, CSP OK');
}
main().catch(e=>{console.error("Regression failed",e.code||"test",e.stack.split("\n").find(x=>x.includes("test.cjs:"))?.match(/:\d+:\d+/)?.[0]);process.exitCode=1})
