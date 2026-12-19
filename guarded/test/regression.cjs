'use strict';
// Isolated loopback fixtures only. Never connect to a running browser or its storage.
const assert=require('node:assert/strict'),http=require('node:http');
const {create}=require('./backend.cjs'),{service}=require('./server.cjs');
const listen=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(server.address().port)));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
let stage='initial';
async function test(){
 let model='synthetic-A',ctx=4096,props=200,status=200,mode='',calls=0,delayMs=0,count=1;
 let sent;
 const mock=http.createServer(async(req,res)=>{
  const reply=(value,code=200)=>{res.writeHead(code,{'content-type':'application/json'});res.end(JSON.stringify(value))};
  if(mode==='offline')return req.socket.destroy();
  if(req.url==='/v1/models')return reply({data:Array.from({length:count},(_,i)=>({id:i?'other':model,meta:{n_ctx_train:999999,n_ctx:8192},context_length:8192,limit:{output:1400}}))});
  if(req.url==='/props')return reply({default_generation_settings:{n_ctx:ctx},total_slots:4},props);
  if(req.url!=='/v1/chat/completions')return reply({},404);
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  sent=JSON.parse(Buffer.concat(chunks));calls++;
  if(delayMs)await delay(delayMs);
  if(mode==='switch')model='synthetic-B';
  if(mode==='context')ctx=8192;
  if(mode==='retry'&&calls===1)return reply({},429);
  if(mode==='bad')return reply({});
  if(mode==='redirect'){res.writeHead(307,{Location:'/v1/chat/completions'});return res.end()}
  if(mode==='overflow')return reply({error:{type:'context_length_exceeded'}},400);
  const n=sent.response_format?.json_schema.schema.minItems||1;
  const content=sent.grammar?'译文':JSON.stringify(Array(n).fill('译文'));
  return reply({model:mode==='wrong'?'other':sent.model,choices:[{finish_reason:'stop',message:{content}}]},status)
 });
 const port=await listen(mock),config={backend:'llama.cpp',port},a=create(config);
 let app,browser;
 try{
  stage='backend';
  const first=await a.probe();
  assert.equal(first.context,4096);assert.ok(first.ready);
  for(const bad of [{url:'http://localhost/'},{host:'example.invalid'},{port:'8080'},{port:18083},{context:0},{path:'/load'}])
   assert.throws(()=>create({...config,...bad}));
  const infer=()=>a.translate(['Hello'],false,false,0,first.binding);
  await infer();assert.ok(sent.response_format&&sent.chat_template_kwargs);assert.equal(sent.model,model);
  await a.translate(['G7'],true,false,2,first.binding);assert.ok(sent.grammar);
  count=2;assert.equal((await a.probe()).code,'select');
  assert.equal((await create({...config,model}).probe()).model,model);count=0;
  assert.equal((await a.probe()).code,'unavailable');count=1;
  ctx=1024;assert.equal((await a.probe()).code,'budget');
  ctx=4096;assert.ok((await a.translate(Array(4).fill('a'.repeat(555)),true)).split);
  props=404;assert.equal((await a.probe()).code,'unknown');
  assert.equal((await create({...config,context:6000}).probe()).context,6000);
  for(const backend of ['openai','caldera','strata']){
   const other=create({...config,backend});
   if(backend!=='strata')assert.equal((await other.probe()).code,'unknown');
   const adapter=create({...config,backend,context:4096});
   assert.equal((await adapter.probe()).context,backend==='strata'?8192:4096);
   await adapter.translate(['Hello']);
   assert.ok(!sent.grammar&&!sent.response_format&&!sent.chat_template_kwargs)
  }
  props=200;ctx=8192;calls=0;
  await assert.rejects(infer(),{code:'mismatch'});assert.equal(calls,0);
  ctx=4096;
  for(mode of ['wrong','switch','context','bad']){
   calls=0;await assert.rejects(infer(),{code:mode==='bad'?'protocol':'mismatch'});
   assert.equal(calls,1);ctx=4096;model='synthetic-A'
  }
  mode='redirect';calls=0;await assert.rejects(infer(),{code:'rejected'});assert.equal(calls,1);
  mode='overflow';await assert.rejects(infer(),{code:'budget'});
  mode='retry';calls=0;await infer();assert.equal(calls,2);
  mode='';
  for(status of [400,401,403,409,413,429,502,503]){
   calls=0;await assert.rejects(infer());assert.equal(calls,status===429?2:1)
  }
  console.log('PASS adapters, budget, restrictions, switches, failures and retry');
  status=200;app=service(a);const url='http://127.0.0.1:'+await listen(app);
  for(const path of ['/probe','/backend.json','/backend.cjs','/panel.zh.html','/props','/translate'])assert.equal((await fetch(url+path)).status,403);
  assert.equal((await fetch(url+'/probe',{method:'POST',body:'{}'})).status,403);
  if(!process.argv.includes('--browser'))return;
  stage='launch';
  const {chromium}=require('playwright-core');
  browser=await chromium.launch({...(process.env.CHROME_BIN ? {executablePath:process.env.CHROME_BIN} : {channel:process.env.CHROME_CHANNEL||'chrome'}),args:['--disable-background-networking','--disable-component-update','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],chromiumSandbox:true});
  const context=await browser.newContext({viewport:{width:320,height:720},acceptDownloads:true,serviceWorkers:'block'});
  let blocked=0;
  await context.route('**/*',r=>{if(r.request().url().startsWith(url+'/'))return r.continue();blocked++;return r.abort()});
  const p=await context.newPage();p.setDefaultTimeout(6500);
  let errors=0;p.on('pageerror',()=>errors++);
  const file={name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({first_mes:'Hello {{user}}',description:'Good day'}))};
  const load=async()=>{
   await p.goto(url);
   await p.waitForSelector('#backend[data-ready=true]');
   await p.setInputFiles('#fileInput',file);
   await p.waitForSelector('#resultArea:visible')
  };
  const waitStatus=text=>p.waitForFunction(t=>document.getElementById('status').textContent.includes(t),text);
  stage='offline';
  mode='offline';
  await p.goto(url);await p.waitForSelector('#backend[data-ready=false]');
  assert.ok(await p.isDisabled('#btnTranslateAll'));
  assert.ok(await p.evaluate(()=>document.querySelector('#backend').textContent.includes('未连接')));
  mode='';
  stage='small-screen';
  await load();
  assert.ok(await p.evaluate(()=>document.documentElement.lang==='zh-CN'&&!/[가-힣]/.test(document.body.innerText)&&document.documentElement.scrollWidth<=innerWidth));
  stage='low-window';
  ctx=1024;await p.click('#detect');await p.waitForSelector('#backend[data-ready=false]');
  assert.ok(await p.isDisabled('#btnTranslateAll'));
  assert.ok(await p.evaluate(()=>document.querySelector('#backend').textContent.includes('上下文不足')));
  ctx=4096;await load();
  stage='502';
  status=502;calls=0;
  await p.click('#btnTranslateAll');await waitStatus('服务不可用');assert.equal(calls,1);
  assert.ok(await p.isDisabled('#btnSaveJson'));
  stage='switch';
  status=200;mode='switch';await p.click('#btnTranslateAll');await waitStatus('变化');
  assert.ok(await p.isDisabled('#btnSaveJson'));
  mode='';model='synthetic-A';delayMs=450;await load();
  stage='pause-resume';
  const pending=p.waitForRequest(r=>r.url()===url+'/translate');
  await p.click('#btnTranslateAll');await pending;await p.click('#pause');await waitStatus('已暂停');
  await p.waitForSelector('#btnRetryFailed:enabled');await waitStatus('1 / 2');
  model='synthetic-B';await load();await waitStatus('恢复断点');assert.ok(await p.isDisabled('#btnRetryFailed'));
  model='synthetic-A';delayMs=0;await load();await p.click('#btnRetryFailed');await waitStatus('校验通过');
  const download=p.waitForEvent('download');await p.click('#btnSaveJson');
  const back=JSON.parse(require('node:fs').readFileSync(await (await download).path()));
  assert.ok(back.first_mes.includes('{{user}}'));
  stage='legacy';
  await p.evaluate(()=>{
   const k=Object.keys(localStorage).find(x=>x.startsWith('chara:guard:2:'));
   localStorage.setItem(k.replace(':2:',':1:'),JSON.stringify([[0,'旧译文']]));
   localStorage.removeItem(k)
  });
  await load();await waitStatus('旧版断点');
  p.once('dialog',d=>d.dismiss());calls=0;await p.click('#btnRetryFailed');await waitStatus('已暂停');assert.equal(calls,0);
  p.once('dialog',d=>d.accept());await p.click('#btnRetryFailed');await waitStatus('校验通过');assert.equal(calls,1);
  assert.equal(await p.evaluate(()=>localStorage.length),2);
  stage='clear';
  p.once('dialog',d=>d.accept());await Promise.all([p.waitForEvent('load'),p.click('#clear')]);
  assert.equal(await p.evaluate(()=>localStorage.length),0);
  assert.equal(errors+blocked,0);
  console.log('PASS isolated Chrome 320px, Chinese UI, failure pause, switch, resume, legacy confirmation, macro export, clear, no external requests')
 }finally{await browser?.close();app?.close();mock.close()}
}
test().catch(e=>{console.error('FAIL',stage,e.name,e.stack.split('\n').find(l=>l.includes('regression.cjs:'))?.match(/:\d+:\d+/)?.[0]);process.exitCode=1})
