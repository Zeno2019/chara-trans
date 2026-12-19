'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {create,Fault,failure}=require('./backend.cjs');
let adapter;
try{adapter=create(JSON.parse(fs.readFileSync(path.join(__dirname,'backend.json'),'utf8').replace(/^\uFEFF/,'')))}
catch{
 const err=new Fault('config');
 adapter={probe:async()=>({ready:false,...failure(err)}),translate:async()=>{throw err}}
}
const host='127.0.0.1',port=18083;
const assets=new Map(['local.html','engine.js','guard.js','ui.js'].map(name=>[name==='local.html'?'/':'/'+name,fs.readFileSync(path.join(__dirname,name))]));
function service(backend=adapter){
 let last=Date.now(),busy=false;
 const server=http.createServer(async(req,res)=>{
  const authority=host+':'+server.address().port;
  const h=req.headers,method=req.method;
  function reply(status,value='{}',type='application/json'){
   res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer',
    'Cross-Origin-Resource-Policy':'same-origin','Cross-Origin-Opener-Policy':'same-origin','X-Content-Type-Options':'nosniff',
    'X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'"});
   res.end(value)
  }
  if(h.host!==authority||req.socket.remoteAddress!==host||(h.origin&&h.origin!=='http://'+authority))return reply(403);
  if(method==='GET'&&assets.has(req.url)){
   if(h['sec-fetch-site']==='cross-site'&&req.url!=='/')return reply(403);
   last=Date.now();return reply(200,assets.get(req.url),req.url==='/'?'text/html':'text/javascript')
  }
  if(method!=='POST'||!['/translate','/probe'].includes(req.url)||h.origin!=='http://'+authority||h['sec-fetch-site']!=='same-origin'||
   h['x-chara']!=='1'||h['content-type']!=='application/json'||!(+h['content-length']<=10000))return reply(403);
  const translating=req.url==='/translate';
  if(translating&&busy)return reply(409,JSON.stringify(failure(new Fault('busy'))));
  if(translating)busy=true;
  try{
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   let data;try{data=JSON.parse(Buffer.concat(chunks))}catch{throw new Fault('invalid')}
   if(!translating)return reply(200,JSON.stringify(await backend.probe()));
   const {rows,key,prose,attempt,binding}=data||{};
   if(typeof binding!=='string'||!binding)throw new Fault('invalid');
   reply(200,JSON.stringify(await backend.translate(rows,key,prose,attempt,binding)))
  }catch(e){reply(409,JSON.stringify(failure(e)))}
  finally{last=Date.now();if(translating)busy=false}
 });
 server.requestTimeout=15000;server.headersTimeout=10000;
 const timer=setInterval(()=>{if(!busy&&Date.now()-last>15*60000)server.close()},15000);
 timer.unref();server.once('close',()=>clearInterval(timer));
 return server
}
if(require.main===module)service().listen(port,host);
module.exports={service,...adapter};
