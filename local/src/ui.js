'use strict';
const $=id=>document.getElementById(id),statusText=t=>$('status').textContent=t;
const storePrefix='chara:guard:1:',prefix='chara:guard:2:';
let doc,hash,plan,answers=new Map(),output,busy=false,paused=false,backend,owner,snapshot;
const options=()=>Guard.all.filter(k=>$('save'+k+'Ko').checked);
const storageKey=(p=prefix)=>p+hash+':'+options().join('.');
const fieldNames={first_mes:'开场白',alternate_greetings:'备用开场白',description:'角色描述',personality:'性格',scenario:'情景',mes_example:'对话示例',character_book:'世界书',entries:'条目',content:'正文',keys:'主触发词',key:'主触发词',keysecondary:'副触发词',secondary_keys:'副触发词'};
const mismatch=()=>owner&&backend?.ready&&owner.identity!==backend.identity;
function controls(){
 const valid=Boolean(plan&&plan.jobs.length);
 for(const e of document.querySelectorAll('input, #clear, #dropzone, #detect'))e.disabled=busy;
 $('btnTranslateAll').hidden=!!answers.size||!!output||busy;
 $('btnRetryFailed').hidden=busy||!valid||!!output||!answers.size;
 $('btnTranslateAll').disabled=$('btnRetryFailed').disabled=busy||!valid||!!output||!backend?.ready||!!mismatch();
 $('btnSaveJson').hidden=!!doc?.parts;
 $('btnSavePng').hidden=!doc?.parts;
 $('btnSaveJson').disabled=$('btnSavePng').disabled=busy||!output;
 $('pause').hidden=!busy||!plan;
 $('pause').disabled=paused
}
class Notice extends Error{}
async function post(path,data={}){
 try{
  const r=await fetch(path,{method:'POST',redirect:'error',credentials:'omit',headers:{'Content-Type':'application/json','X-Chara':'1'},
   body:JSON.stringify(data),signal:AbortSignal.timeout(path==='/probe'?12000:265000)});
  const value=await r.json();
  if(!r.ok)throw new Notice(value.message||'翻译服务拒绝了请求，请重新检测。');
  return value
 }catch(e){
  if(e instanceof Notice)throw e;
  throw new Notice('无法连接翻译服务，请在本机面板重新打开 CharaTrans，再点重新检测。')
 }
}
let probeId=0;
async function detect(){
 const n=++probeId;
 let s;
 try{s=await post('/probe')}catch(e){s={ready:false,message:e.message}}
 if(n!==probeId)return;
 backend=s;
 $('backend').dataset.ready=String(s.ready);
 $('backend').textContent=[s.backend,s.model,s.context?'每槽 '+s.context+' 词元（'+s.source+'）':null,
  s.ready?(s.catalogOnly?'接口可用，请确认该模型已加载':s.source==='手动配置'?'接口就绪，窗口未自动核实':'就绪'):s.message].filter(Boolean).join(' · ');
 controls();
 return s
}
function review(){
 $('review').replaceChildren();
 for(const f of plan.fields){
  const row=document.createElement('details'),head=document.createElement('summary');
  let value;try{value=Guard.materialize(f,answers)}catch{}
  head.textContent=(value===undefined?'… ':'✓ ')+'卡片 '+(f.path[0]+1)+' / '+f.path.slice(1).filter(k=>k!=='data').map(k=>Object.hasOwn(fieldNames,k)?fieldNames[k]:k).join(' / ');
  row.append(head);
  for(const v of [f.source,value]){
   const pre=document.createElement('pre');pre.textContent=Array.isArray(v)?v.join(' · '):v??'待翻译';row.append(pre)
  }
  $('review').append(row)
 }
}
function progress(message){
 const done=answers.size,total=plan.jobs.length;
 $('speedModeBadge').textContent=done+' / '+total+' 个片段 · '+plan.books.length+' 条世界书条目';
 statusText((message||(!total?'没有可翻译的英文片段':output?'校验通过，可以导出':mismatch()?'已暂停，请恢复断点使用的模型和后端（'+owner.model+'）':
  paused?'已暂停':busy?'翻译中':done?(owner?'已恢复断点':'旧版断点，续译前需确认原模型'):'待翻译'))+' · '+done+' / '+total)
}
function verify(){
 output=null;
 if(plan.jobs.length&&answers.size===plan.jobs.length)output=Guard.exportCard(plan,answers);
 review();progress();controls()
}
function prepare(){
 plan=output=owner=null;paused=false;answers=new Map();$('review').replaceChildren();$('speedModeBadge').textContent='';
 try{
  plan=Guard.plan(doc,options());
  snapshot=localStorage.getItem(storageKey());
  const saved=snapshot===null?null:JSON.parse(snapshot);
  if(snapshot!==null){
   if(!saved?.owner?.identity||!saved.owner.model)throw Error();
   owner=saved.owner
  }
  const rows=saved?saved.answers:JSON.parse(localStorage.getItem(storageKey(storePrefix))||'[]');
  if(!Array.isArray(rows))throw Error();
  for(const [id,v] of rows){
   const j=plan.jobs[id];if(j&&j.id===id&&Guard.valid(j.text,v,j.key))answers.set(id,v)
  }
  verify()
 }catch(e){
  plan=output=null;answers.clear();
  statusText(e.message==='empty'?'所选字段为空，请调整翻译选项。':'选项、断点或受保护结构校验失败，已禁止导出。');controls()
 }
}
async function loadFile(file){
 if(busy||!file)return;
 plan=doc=output=null;busy=true;controls();$('resultArea').hidden=true;paused=false;
 statusText('正在校验文件…');
 try{
  if(file.size>64*1024*1024)throw Error();
  const bytes=new Uint8Array(await file.arrayBuffer());
  hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join('-');
  doc=Guard.read(bytes);$('resultArea').hidden=false;busy=false;prepare()
 }catch{statusText('文件超过 64 MB、格式不支持或已损坏，已禁止导出。')}
 finally{busy=false;$('fileInput').value='';controls()}
}
function save(){
 if(!answers.size)return;
 try{
  if(localStorage.getItem(storageKey())!==snapshot)throw new Notice('其他页面已更改断点，请重新打开原文件，以免覆盖。');
  const next=JSON.stringify({owner,answers:[...answers]});
  localStorage.setItem(storageKey(),next);snapshot=next
 }catch(e){
  if(e instanceof Notice)throw e;
  throw new Notice('断点写入失败，请保留本页并检查浏览器存储空间。')
 }
}
async function run(){
 if(busy||!plan||output)return;
 const prior=backend;
 busy=true;paused=false;controls();progress('正在核对模型');
 try{
  const s=await detect();
  if(!s?.ready)throw new Notice(s?.message||'请重新检测模型。');
  if(prior?.binding!==s.binding||mismatch())throw new Notice('模型或上下文已变化，请核对当前配置后再试。');
  if(paused)return;
  if(s.catalogOnly&&!confirm('接口只提供模型列表。请确认已在本机加载 '+s.model+'，每槽上下文为 '+s.context+'，且该服务不会自动切换模型。是否继续？')){
   paused=true;return
  }
  if(answers.size&&!owner&&!confirm('旧版断点未记录模型。仅在确认原译文也使用 '+s.model+' 时继续。取消将保留原断点。')){
   paused=true;return
  }
  owner={identity:s.identity,model:s.model};
  if(answers.size)save();
  progress();
  let interrupted;
  const monitor=async()=>{
   const check=await detect();
   if(!check||!busy)return;
   if(!check.ready||check.binding!==s.binding){
    interrupted=new Notice(check.message||'模型或上下文已变化，本批结果未采用。');
    paused=true;controls();progress('已暂停 · '+interrupted.message)
   }
  };
  const timer=setInterval(monitor,6000);
  try{
   await Guard.run(plan,answers,async(rows,key,prose,attempt)=>{
    const value=await post('/translate',{rows,key,prose,attempt,binding:s.binding});
    if(interrupted)throw interrupted;
    return value
   },
   ()=>{save();progress()},()=>paused);
  }finally{clearInterval(timer);probeId++}
  busy=false;verify()
 }catch(e){
  paused=true;output=null;
  const reason=e instanceof Notice?e.message:e.message==='exhausted'?'多次返回的译文未通过校验，请检查模型输出后再续译。':'保护或导出校验失败，已禁止导出。';
  progress('已暂停 · '+reason);review();
  if(e instanceof Notice)await detect()
 }finally{busy=false;controls();if(paused&&$('status').textContent.startsWith('正在'))progress()}
}

function download(){
 if(busy||!output)return;
 const a=document.createElement('a'),url=URL.createObjectURL(new Blob([output],{type:'application/octet-stream'}));
 a.href=url;a.download='已翻译.'+(doc.parts?'png':'json');a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
}
$('fileInput').onchange=e=>loadFile(e.target.files[0]);
$('dropzone').onclick=e=>{if(e.target!==$('fileInput'))$('fileInput').click()};
window.ondragover=e=>e.preventDefault();
window.ondrop=e=>{e.preventDefault();loadFile(e.dataTransfer.files[0])};
for(const e of document.querySelectorAll('input[type=checkbox]'))e.onchange=prepare;
$('btnTranslateAll').onclick=$('btnRetryFailed').onclick=run;
$('btnSavePng').onclick=$('btnSaveJson').onclick=download;
$('detect').onclick=async()=>{if(await detect()&&plan&&!busy)progress()};
$('pause').onclick=()=>{paused=true;controls();statusText('正在暂停，等待当前批次结束…')};
$('clear').onclick=()=>{
 if(!busy&&confirm('确定删除此浏览器中本工具的全部新旧断点并重置页面？此操作无法撤销。')){
  try{
   for(const k of Object.keys(localStorage))if(k.startsWith(storePrefix)||k.startsWith(prefix))localStorage.removeItem(k);
   location.reload()
  }catch{statusText('清除失败，请检查浏览器的本机存储权限。')}
 }
};
controls();detect();
