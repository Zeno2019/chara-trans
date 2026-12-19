const z=require('zlib'),crypto=require('crypto'),assert=require('assert/strict');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'), B=Buffer.from, cat=Buffer.concat;
const u=n=>{let b=Buffer.alloc(4);b.writeUInt32BE(n);return b}, chunk=(k,b)=>cat([u(b.length),B(k),b,u(z.crc32(cat([B(k),b])))]);
const png=chunks=>cat([B('89504e470d0a1a0a','hex'),chunk('IHDR',cat([u(2),u(1),B([8,2,0,0,0])])),chunk('tEXt',B('Comment\0KEEP')),chunk('IDAT',z.deflateSync(B([0,0,0,255,255,0,0]))),...chunks.map(([k,c])=>chunk('tEXt',B(k+'\0'+B(JSON.stringify(c)).toString('base64')))),chunk('IEND',B(''))]);
function readPNG(b){
 b=Buffer.from(b);
 let plain=[b.subarray(0,8)], cards={};for(let i=8;i<b.length;){
 let n=b.readUInt32BE(i),end=i+n+12, type=b.toString('ascii',i+4,i+8), d=b.toString('utf8',i+8,end-4);
 assert.equal(z.crc32(b.subarray(i+4,end-4)),b.readUInt32BE(end-4));
 if(type==='tEXt'&&/^(chara|ccv3)\0/.test(d)){let [k,s]=d.split('\0');assert(!cards[k]);cards[k]=JSON.parse(B(s,'base64').toString())}
 else plain.push(b.subarray(i,end)); i=end}
 return {plain:hash(cat(plain)),cards}
}
const entry=i=>({id:i,keys:['Moon','River'],secondary_keys:['Night'],content:'The moon shines for {{char}}.',name:'Sky',enabled:true,insertion_order:i,selective:true,extensions:{kept:i}});
function card(v){return {spec:'chara_card_v'+v,spec_version:v+'.0',data:{name:'Star'+v,description:'A quiet guide. {{char}} knows {{user}}. {{getvar::flag}}',scenario:'At dusk.',personality:'Calm.',first_mes:'Hello, {{user}}!',alternate_greetings:['Good morning.'],mes_example:'<START>\n{{char}}: Hello!',creator_notes:'Keep notes',system_prompt:'Keep system',post_history_instructions:'Keep post',creator:'Test',tags:['Sky'],character_version:'1',extensions:{keep:{a:1},regex_scripts:[{findRegex:'Moon',replaceString:'{{char}}',disabled:true}]},character_book:{name:'Book',extensions:{keep:true},entries:[entry(1)]},...(v===3?{group_only_greetings:['Group hello.'],assets:[{type:'icon',uri:'ccdefault:',name:'main',ext:'png'}],nickname:'Three',source:['TEST'],creation_date:1000000}: {})}}}
const v2=card(2),v3=card(3);
module.exports={assert,entry,card,png,readPNG,v2,v3};
