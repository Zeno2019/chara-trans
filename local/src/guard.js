'use strict';
const Guard=(()=>{
const CT=typeof module==='object'?require('./engine.js'):CharaTrans;
const enc=new TextEncoder(), dec=new TextDecoder('utf-8',{fatal:true});
const stringify=JSON.stringify, equal=(a,b)=>stringify(a)===stringify(b);
function check(ok,code='format'){if(!ok)throw Error(code)}
// Reject duplicate keys and unsafe numerical round trips, including inside extensions.
function parse(s){
 const data=JSON.parse(s), stack=[];
 for(const m of s.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)){
  let t=m[0];
  if(t==='{')stack.push(new Set());
  else if(t==='}')stack.pop();
  else if(t.endsWith(':')){
   let k=JSON.parse(t.slice(0,-1)),keys=stack.at(-1);
   check(!keys.has(k)); keys.add(k)
  }else if(t[0]!=='"'){
   let n=Number(t);check(Number.isFinite(n)&&(!Number.isInteger(n)||Number.isSafeInteger(n))&&!Object.is(n,-0));
   if(!/[eE]/.test(t)&&t.includes('.'))check(t.replace(/0+$/,'').replace(/\.$/,'')===String(n)||String(n).includes('e'))
  }
 }
 return data
}
function concat(arr){
 const b=new Uint8Array(arr.reduce((n,a)=>n+a.length,0)); let i=0;
 for(const a of arr){b.set(a,i);i+=a.length}return b
}
function base64(bytes){
 let s='';for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384));
 return btoa(s)
}
function read(bytes){
 check(bytes.length>0&&bytes.length<=64*1024*1024);
 if(bytes[0]!==137)return {cards:[parse(dec.decode(bytes))],parts:null};
 check(base64(bytes.slice(0,8))==='iVBORw0KGgo=');
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),cards=[],parts=[bytes.slice(0,8)],seen=new Set();
 let i=8,last='';
 while(i<bytes.length){
  const end=i+12+v.getUint32(i);check(end<=bytes.length&&last!=='IEND');
  const type=dec.decode(bytes.subarray(i+4,i+8));check(i>8||type==='IHDR');
  check(CT.crc32(bytes.subarray(i+4,end-4))===v.getUint32(end-4),'crc');
  const d=bytes.subarray(i+8,end-4);
  const key=['tEXt','iTXt','zTXt'].includes(type)?dec.decode(d.subarray(0,Math.max(0,d.indexOf(0)))):'';
  if(/^(ccv3|chara)$/i.test(key)){
   check(type==='tEXt'&&!seen.has(key.toLowerCase()));seen.add(key.toLowerCase());
   const bin=atob(dec.decode(d.subarray(key.length+1)));
   parts.push({key,index:cards.length});cards.push(parse(dec.decode(Uint8Array.from(bin,c=>c.charCodeAt(0)))))
  }else parts.push(bytes.slice(i,end));
  i=end;last=type
 }
 check(last==='IEND'&&cards.length);return {parts,cards}
}
function write(doc,cards){
 const out=doc.parts?concat(doc.parts.map(x=>x.key?CT.createPngChunk(x.key,base64(enc.encode(stringify(cards[x.index])))):x)):enc.encode(stringify(cards[0],null,2));
 const back=read(out);check(equal(back.cards,cards),'readback');
 if(doc.parts)check(doc.parts.length===back.parts.length&&doc.parts.every((p,i)=>{
  const q=back.parts[i];return p.key?equal(p,q):q.length===p.length&&p.every((b,j)=>b===q[j])
 }),'png');
 return out
}
// Collect spans independently of model output. Overlapping spans are never translated.
const opaque=[
 /\$\([^()\r\n]*\)|\{\$[\w.:-]+\}|\$\{[^{}]*\}|\{\{[^{}]*\}\}|\b(?:javascript|data|file|blob):[^\s<>]+/gi,
 /^(?:[ \t]*(?:[\w$.]+\s*=\s*(?:function|async|\([^)]*\)\s*=>)|[\w$.]+\([^\r\n]*\);?\s*$|\/[^\r\n]*\/[dgimsuvy]*\s*$)).*$/gim,
 /~~~[\s\S]*?(?:~~~|$)|\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)|\x60[^\x60\r\n]*(?:\x60|(?=[\r\n])|$)/g,
 /<!--[\s\S]*?(?:-->|$)|<(script|style|code|pre|svg|iframe|object|template|textarea|regex)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,
 /<%[\s\S]*?%>|<\/?[A-Za-z!](?:[^<>"']|"[^"]*"|'[^']*')*>|<\|[^>]*\|>/g,
 /\$\{[^{}]*\}|\{\%[\s\S]*?%\}|\[\[[^\r\n]*?\]\]|\{[a-zA-Z_][\w.:/-]*\}|(?:[$@#%][\w.:-]+%?)|\\(?:[a-zA-Z]+\[[^\]]*\]|.)|%\d*\$?[sdif]|https?:\/\/[^\s<>]+|\/(?:\\.|[^/\\\r\n])+\/[dgimsuvy]*(?=\s|$|[),;])/g,
 /^(?:[ \t]*(?:\/[a-z]+[\s|]|(?:const|var|let|function|import|export|return|class|def|if|while|for)\s|(?:window|document|console)\.|[\w$.]+\s*\([^)]*\)\s*;|(?:regex|findRegex|replaceString)\s*[:=]|\/\/|<\?)).*$/gim,
 /\b[A-Za-z_][\w.-]*[ \t]*=|[\r\n]+|[*]+/g
];
function spans(s){
 let ranges=[],start,depth=0;
 for(const m of s.matchAll(/\{\{|\}\}/g)){
  if(m[0]==='{{'){if(!depth)start=m.index;depth++}
  else{check(depth>0,'macro');if(!--depth)ranges.push([start,m.index+2])}
 }
 check(!depth,'macro');
 for(const re of opaque)for(const m of s.matchAll(re))ranges.push([m.index,m.index+m[0].length]);
 ranges.sort((a,b)=>a[0]-b[0]);
 const result=[];
 for(const [a,b] of ranges){
  const p=result.at(-1);if(p&&a<p[1])p[1]=Math.max(b,p[1]);else result.push([a,b])
 }
 return result
}
const locked=s=>spans(s).map(([a,b])=>s.slice(a,b));
const macros=s=>s.match(/\{\{[^{}]*\}\}/g)||[];
const size=s=>enc.encode(s).length;
function pieces(s){
 const out=[];let pos=0;
 for(const [a,b] of [...spans(s),[s.length,s.length]]){
  let t=s.slice(pos,a);pos=b;
  while(t.length>720||size(t)>720){
   let n=0,k=0;
   for(const c of t){n+=size(c);if(n>720)break;k+=c.length}
   const cut=Math.max(...['. ','! ','? ','; ', ', '].map(x=>t.lastIndexOf(x,k-2)+1));
   if(cut>k/2)k=cut;else if(t.lastIndexOf(' ',k)>k/2)k=t.lastIndexOf(' ',k);
   out.push(t.slice(0,k));t=t.slice(k)
  }
  out.push(t,{fixed:s.slice(a,b)})
 }
 return out
}
function valid(src,value,key){
 if(typeof value!=='string'||!value.trim()||!value.isWellFormed()||value.length>src.length*4+48)return false;
 if(/[\x00-\x1f<>\x60{}\\$]|(?:javascript|data|file|blob|https?):|^\s*(?:error\b|HTTP \d|translation failed|sorry\b|错误|翻译失败|抱歉|对不起)|(?:\[\[|\]\])/i.test(value))return false;
 try{if(locked(value).length)return false}catch{return false}
 if(key&&/[,，;；|/]/.test(value))return false;
 if(!/\p{Script=Han}/u.test(value))return false;
 const words=src.match(/[a-z]+/gi)||[],han=value.match(/\p{Script=Han}/gu)||[];
 if(words.length>=6&&han.length<words.length*.45)return false;
 if(words.length>10&&(value.match(/[a-z]+/gi)||[]).length>words.length*.55)return false;
 if(!equal(src.match(/\d+/g),value.match(/\d+/g)))return false;
 return true
}
const all=['Greeting','Desc','Personality','Scenario','MesExample','Lorebook'];
function plan(doc,options=all){
 const jobs=[],fields=[],books=[],on=x=>options.includes(x);
 function add(path,source,key=false,prose=false){
  const field={path,source,key,prose,parts:[]};fields.push(field);
  function tokenize(s){
   return pieces(s).map(p=>{
    if(typeof p!=='string')return p;
    const text=p.trim();if(!/[a-z]/i.test(text))return {fixed:p};
    const job={id:jobs.length,text,key,prose,before:p.slice(0,p.indexOf(text)),after:p.slice(p.indexOf(text)+text.length)};
    jobs.push(job);return job
   })
  }
  if(!key)field.parts=tokenize(source);
  else {
   const raw=Array.isArray(source)?source:source.split(',');
   for(const word of raw){
    check(typeof word==='string');
    if(!/[a-z]/i.test(word)||/[/\\^$|*+?{}()[\]<>@%#\x60=]|[\r\n]/.test(word)||spans(word).length)continue;
    check(size(word)<720,'key');field.parts.push(...tokenize(word))
   }
  }
 }
 for(const [i,card] of doc.cards.entries()){
  check(card&&typeof card==='object'&&!Array.isArray(card));
  const d=card.data??card,root=d===card?[i]:[i,'data'];
  check(d&&typeof d==='object'&&!Array.isArray(d));
  function text(obj,path,k,prose){
   if(obj[k]==null)return;check(typeof obj[k]==='string');
   if(obj[k].trim())add([...path,k],obj[k],false,prose)
  }
  for(const [k,opt] of Object.entries({first_mes:'Greeting',description:'Desc',personality:'Personality',scenario:'Scenario',mes_example:'MesExample'}))
   if(on(opt))text(d,root,k,opt==='Greeting'||opt==='MesExample');
  if(on('Greeting')&&d.alternate_greetings!=null){
   check(Array.isArray(d.alternate_greetings));
   d.alternate_greetings.forEach((_,j)=>text(d.alternate_greetings,[...root,'alternate_greetings'],j,true))
  }
  const book=CT.getCardCharacterBook(card);
  if(!on('Lorebook')||!book)continue;
  const base=book===card?[i]:book===d?root:book===d.character_book?[...root,'character_book']:[i,'character_book'];
  check(book.entries&&typeof book.entries==='object');
  const ids=Object.keys(book.entries);
  CT.getLorebookEntries(book).forEach((entry,j)=>{
   check(entry&&typeof entry==='object');
   const p=[...base,'entries',ids[j]];books.push(p);
   text(entry,p,'content',false);
   if(entry.use_regex||entry.useRegex||entry.regex||entry.extensions?.use_regex||entry.extensions?.useRegex)return;
   for(const k of ['keys','secondary_keys','key','keysecondary']){
    if(entry[k]==null)continue;
    check(Array.isArray(entry[k])||typeof entry[k]==='string');
    add([...p,k],entry[k],true)
   }
  })
 }
 check(fields.length,'empty');
 return {doc,jobs,fields,books,options}
}
function materialize(f,answers){
 const vals=f.parts.map(p=>{
  if('fixed' in p)return p.fixed;
  const v=answers.get(p.id);check(valid(p.text,v,p.key),'missing');return p.before+v.trim()+p.after
 });
 if(f.key){
  const array=Array.isArray(f.source),old=array?f.source:f.source.split(',');
  const seen=new Set(old.map(x=>x.trim())),extra=[];
  for(let v of vals){v=v.trim();if(v&&!seen.has(v)){extra.push(v);seen.add(v)}}
  return array?[...old,...extra]:[f.source,...extra].join(',')
 }
 const result=vals.join('');
 check(equal(locked(result),locked(f.source))&&equal(macros(result),macros(f.source)),'protected');
 return result
}
function at(obj,path){return path.reduce((o,k)=>{check(Object.hasOwn(o,k));return o[k]},obj)}
function assign(obj,path,v){at(obj,path.slice(0,-1))[path.at(-1)]=v}
function exportCard(p,answers){
 check(p.jobs.length>0&&answers.size===p.jobs.length,'missing');
 const cards=structuredClone(p.doc.cards);
 for(const f of p.fields)assign(cards,f.path,materialize(f,answers));
 const bytes=write(p.doc,cards),back=read(bytes).cards;
 for(const f of p.fields){
  check(equal(at(back,f.path),materialize(f,answers)),'readback');assign(back,f.path,f.source)
 }
 check(equal(back,p.doc.cards),'scope');return bytes
}
async function run(p,answers,request,save=()=>{},paused=()=>false){
 const pending=p.jobs.filter(j=>!valid(j.text,answers.get(j.id),j.key));
 const stats={requests:0,failed:0,invalid:0,errors:0,cut:0,noHan:0,number:0,other:0};
 async function batch(group,attempt=0){
  if(paused())return;
  const rows=group.map(j=>j.text);stats.requests++;let result;
  // Transport and backend errors must escape immediately. Only a successful
  // response with unusable translation text can trigger content retries.
  const res=await request(rows,group[0].key,group[0].prose,attempt);
  if(res?.split===true){
   check(group.length>1,'budget');
   const mid=Math.ceil(group.length/2);
   await batch(group.slice(0,mid),attempt);
   await batch(group.slice(mid),attempt);
   return
  }
  check(['stop','length'].includes(res?.finish_reason)&&typeof res.content==='string','protocol');
  try{
   if(res.finish_reason==='length')stats.cut++;
   check(res.finish_reason==='stop'&&typeof res.content==='string');
   result=parse(res.content);check(Array.isArray(result)&&result.length===group.length)
  }catch{stats.errors++;result=[]}
  const retry=[];
  group.forEach((j,i)=>{
   if(valid(j.text,result[i],j.key))answers.set(j.id,result[i]);
   else {retry.push(j);if(result.length){
    stats.invalid++;
    if(typeof result[i]!=='string'||!/\p{Script=Han}/u.test(result[i]))stats.noHan++;
    else if(!equal(j.text.match(/\d+/g),result[i].match(/\d+/g)))stats.number++;
    else stats.other++
   }}
  });
  await save(stats);
  if(retry.length&&attempt<4&&!paused()){
   if(!result.length)await new Promise(r=>setTimeout(r,300));
   const n=attempt===0?Math.ceil(retry.length/2):1;
   for(let i=0;i<retry.length;i+=n)await batch(retry.slice(i,i+n),attempt+1)
  }else if(retry.length&&!paused())throw Error("exhausted")
 }
 for(let i=0;i<pending.length&&!paused();){
  const g=[pending[i++]];
  while(i<pending.length&&g.length<20&&g[0].key===pending[i].key&&g[0].prose===pending[i].prose&&size(stringify([...g,pending[i]].map(j=>j.text)))<=2400)g.push(pending[i++]);
  await batch(g)
 }
 stats.failed=p.jobs.length-answers.size;
 return stats
}
return {plan,read,run,exportCard,all,materialize,locked,macros,at,valid,parse}
})();
if(typeof module==='object')module.exports=Guard;
