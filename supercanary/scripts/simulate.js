#!/usr/bin/env node
'use strict';
// Trusted local source only. A Node VM is not a security boundary.
const fs = require('node:fs');
const vm = require('node:vm');
const check = (ok, message) => { if (!ok) throw Error(message); };

function parse(html) {
  check(Buffer.byteLength(html)<=2097152, 'HTML size limit');
  let manifest, css='', scripts=[];
  const markup=html.replace(/<!--[\s\S]*?-->|<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi,
    (_,tag,attrs,body)=>{
      if(!tag) return '';
      if(tag.toLowerCase()==='style') css+=body+'\n';
      else if(/\bid\s*=\s*["']?supercanary-manifest\b/i.test(attrs)) {
        check(!manifest,'Duplicate manifest');
        manifest=JSON.parse(body);
      } else {
        check(/^\s*(?:type=["']?text\/javascript["']?)?\s*$/i.test(attrs),'Unsupported script');
        scripts.push(body);
      }
      return '';
    });
  const mediaCond='\\(\\s*(?:(?:min|max)-width\\s*:\\s*[0-9]{1,5}px|prefers-reduced-motion\\s*:\\s*(?:reduce|no-preference)|prefers-color-scheme\\s*:\\s*(?:dark|light)|hover\\s*:\\s*(?:hover|none)|pointer\\s*:\\s*(?:fine|coarse))\\s*\\)';
  const clean=css
    .replace(new RegExp('@media\\s*'+mediaCond+'(?:\\s+and\\s+'+mediaCond+')*\\s*\\{','gi'),'{')
    .replace(/@keyframes\s+[a-zA-Z][a-zA-Z0-9_-]{0,63}\s*\{/gi,'{')
    .replace(/(?<=[{;\s])content\s*:\s*(?:""|'')/gi,'content:none');
  const functions='rgb rgba hsl hsla calc min max clamp translate translatex translatey translate3d translatez scale scalex scaley scale3d rotate rotatex rotatey rotatez skew skewx skewy perspective cubic-bezier steps linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient repeat minmax fit-content blur brightness contrast drop-shadow grayscale hue-rotate invert opacity saturate sepia color-mix nth-child nth-of-type nth-last-child nth-last-of-type not is where has'.split(' ');
  check(Buffer.byteLength(css.trimEnd())<=65536 && /^[a-zA-Z0-9\s#.,:%;{}()\[\]=+*>~_-]*$/.test(clean)
    && !/--|\b(?:url|image-set|src|expression|var|attr|paint|element)\s*\(/i.test(clean)
    && [...clean.matchAll(/([a-zA-Z-]+)\s*\(/g)].every(m=>functions.includes(m[1].toLowerCase())), 'Unsupported CSS');
  manifest ??= {};
  const {collections={},access}=manifest;
  const keys='background_color collections assets storage capabilities access connections completion completion_files'.split(' ');
  check(Object.keys(manifest).every(k=>keys.includes(k)) && Object.keys(collections).length<=20,'Invalid manifest');
  check(manifest.background_color===undefined || (typeof manifest.background_color==='string' && /^#[0-9a-fA-F]{6}$/.test(manifest.background_color)),'Invalid manifest');
  check(!access || Object.keys(access).length===Object.keys(collections).length,'Access mismatch');
  for(const [name,s] of Object.entries(collections)){
    const fields=Object.keys(s.properties);
    check(/^[a-z][a-z0-9_]{0,47}$/.test(name) && s.type==='object' && s.additionalProperties===false &&
      fields.length>0 && fields.length<=50 && (s.required||[]).every(f=>fields.includes(f)),'Invalid schema '+name);
    if(access){
      const p=access[name], a=p?.agent_write||[];
      check(p && typeof p.create==='boolean' && [p.read,p.write,a].every(list=>Array.isArray(list)&&
        list.length===new Set(list).size && list.every(f=>fields.includes(f))) &&
        (!a.length || (p.sharing==='local' && a.every(f=>p.write.includes(f)))),'Invalid access '+name);
    }
  }
  const ids=[...markup.matchAll(/<canvas\b[^>]*?\sid\s*=\s*["']?([^\s"'<>]+)/gi)].map(m=>m[1]);
  return {manifest,ids,source:scripts.join('\n;\n')};
}

function renderer(ids,assets){
  const nodes=new Map(),canvasModes=new WeakMap(),pathSizes=new Map(),assetImages=new Map(),assetFonts=new Set();
  const performance={now:()=>Date.now()};
  const context=new Proxy({}, {get:()=>()=>{}});
  for(const [name,asset] of Object.entries(assets)){
    if(asset.width && asset.height) assetImages.set(name,{naturalWidth:asset.width,naturalHeight:asset.height});
    if(asset.content_type?.startsWith('font/')) assetFonts.add(name);
  }
  function reset(next){
    nodes.clear(); pathSizes.clear();
    for(const id of next)nodes.set(id,{isConnected:true,tagName:'CANVAS',getContext:()=>context});
  }
  reset(ids);
  // BEGIN host.js
const MAX_TEXT_BATCH=1024, MAX_TEXT_SECOND=16384, MAX_TEXT_CALLS_BATCH=64, MAX_TEXT_CALLS_SECOND=1024;
let textUnits=0,textCalls=0,textWindow=0;
const MAX_DRAW_PIXELS=16000000, MAX_DRAW_PIXELS_SECOND=256000000;
let drawnPixels=0,drawWindow=0,jsonReplyBytes=0,jsonWindow=0;
const MAX_PIXELS=8388608, MAX_PATH=4096, MAX_PATHS=16384, MAX_PREVIEW_BYTES=16777216;
function canvasFont(value){
 if(typeof value!=='string'||value.length>64)return null;
 const match=/^([1-9][0-9]{0,2})px ([A-Za-z][A-Za-z0-9_-]{0,47})$/.exec(value);
 if(!match||Number(match[1])>128)return null;
 const name=match[2];
 if(assetFonts.has(name))return match[1]+'px "'+name+'"';
 return name==='sans-serif'?match[1]+'px sans-serif':null;
}
let checkingCommand=0;
function draw(id,commands){
 const el=nodes.get(id);if(canvasModes.get(el)==='native'||el?.tagName!=='CANVAS'||!el.isConnected||!Array.isArray(commands)||commands.length>2500)throw Error('Invalid drawing');
 const arity={clearRect:4,fillRect:4,strokeRect:4,beginPath:0,closePath:0,moveTo:2,lineTo:2,stroke:0,fill:0,arc:5};
 const scoped=commands.some(c=>Array.isArray(c)&&['save','restore','clip','setTransform','globalAlpha'].includes(c[0]));
 let pixels=0,characters=0,calls=0,clips=0;
 let matrix=[1,0,0,1],stack=[];
 let size=scoped?0:(pathSizes.get(id)||0),total=Array.from(pathSizes.values()).reduce((a,b)=>a+b,0)-(pathSizes.get(id)||0);
 // Admit the complete batch before touching the canvas, including retained paths
 // from previous messages. A stroke/fill does not clear a Canvas current path.
 for(const command of commands){
  checkingCommand++;
  if(!Array.isArray(command))throw Error('Invalid drawing command');const [op,...a]=command;
  if(op==='save'&&a.length===0){
   if(stack.length>=16)throw Error('Drawing stack limit exceeded');stack.push(matrix);
  }else if(op==='restore'&&a.length===0){
   if(!stack.length)throw Error('Unbalanced drawing stack');matrix=stack.pop();
  }else if(op==='setTransform'&&a.length===6&&a.every((n,i)=>Number.isFinite(n)&&Math.abs(n)<=(i<4?32:10000))){matrix=a.slice(0,4);
  }else if(op==='globalAlpha'&&a.length===1&&Number.isFinite(a[0])&&a[0]>=0&&a[0]<=1){}
  else if(op==='clip'&&a.length===0){
   if(!stack.length)throw Error('Clip requires save/restore');
   clips+=size;if(clips>MAX_PATH||total+clips+size>MAX_PATHS)throw Error('Graphics budget exceeded');
  }else if(Object.hasOwn(arity,op)&&a.length===arity[op]&&a.every(n=>Number.isFinite(n)&&Math.abs(n)<=10000)){
   if(op==='arc'&&a[2]<0)throw Error('Invalid drawing command');
   if(op==='beginPath')size=0;
   else if(['moveTo','lineTo','closePath','arc'].includes(op))size+=op==='arc'?8:1;
   if(size>MAX_PATH||total+size+clips>MAX_PATHS)throw Error('Graphics budget exceeded');
  }else if(op==='drawImage'){
   const image=assetImages.get(a[0]);
   if(!image)throw Error('Missing sprite');
   if(![3,5,9].includes(a.length)||!a.slice(1).every(n=>Number.isFinite(n)&&Math.abs(n)<=10000))throw Error('Invalid drawing command');
   const w=image.naturalWidth,h=image.naturalHeight;
   const [sx,sy,sw,sh,dx,dy,dw,dh]=a.length===9?a.slice(1):[0,0,w,h,a[1],a[2],a.length===5?a[3]:w,a.length===5?a[4]:h];
   if(sx<0||sy<0||sw<=0||sh<=0||sx+sw>w||sy+sh>h||dw<=0||dh<=0)throw Error('Invalid sprite bounds');
   // Charge the transformed bounding box, never less than the original area.
   const [a0,b,c,d]=matrix;
   pixels+=Math.max(Math.ceil(dw)*Math.ceil(dh),Math.ceil(Math.abs(a0)*dw+Math.abs(c)*dh)*Math.ceil(Math.abs(b)*dw+Math.abs(d)*dh));if(pixels>MAX_DRAW_PIXELS)throw Error('Graphics budget exceeded');
  }else if(op==='fillText'||op==='strokeText'){
   if(![3,4].includes(a.length)||typeof a[0]!=='string'||a[0].length>256||!a.slice(1).every(n=>Number.isFinite(n)&&Math.abs(n)<=10000)||(a.length===4&&(a[3]<=0||a[3]>2048)))throw Error('Invalid drawing command');
   characters+=a[0].length;calls++;
   if(characters>MAX_TEXT_BATCH||calls>MAX_TEXT_CALLS_BATCH)throw Error('Graphics budget exceeded');
  }else if(op==='font'){if(a.length!==1||!canvasFont(a[0]))throw Error('Invalid canvas font');}
  else if(op==='textAlign'&&a.length===1&&['left','right','center','start','end'].includes(a[0])){}
  else if(op==='textBaseline'&&a.length===1&&['top','hanging','middle','alphabetic','ideographic','bottom'].includes(a[0])){}
  else if(op==='imageSmoothingEnabled'&&a.length===1&&typeof a[0]==='boolean'){}
  else if(['fillStyle','strokeStyle'].includes(op)&&a.length===1&&typeof a[0]==='string'&&/^(#[0-9a-f]{3,8}|[a-z]{1,20})$/i.test(a[0])){}
  else if(op==='lineWidth'&&a.length===1&&Number.isFinite(a[0])&&a[0]>0&&a[0]<=100){}
  else throw Error('Unsupported drawing command');
 }
 checkingCommand=0;
 if(stack.length)throw Error('Unbalanced drawing stack');
 const now=performance.now();if(now-drawWindow>=1000){drawWindow=now;drawnPixels=0;}
 if(now-textWindow>=1000){textWindow=now;textUnits=0;textCalls=0;}
 if(drawnPixels+pixels>MAX_DRAW_PIXELS_SECOND||textUnits+characters>MAX_TEXT_SECOND||textCalls+calls>MAX_TEXT_CALLS_SECOND)throw Error('Graphics budget exceeded');
 drawnPixels+=pixels;textUnits+=characters;textCalls+=calls;
 canvasModes.set(el,'draw');
 const ctx=el.getContext('2d');
 let depth=0;
 // Legacy batches retain their documented styles/path. New state operations
 // opt into a balanced scope so clipping and transforms cannot leak.
 if(scoped)ctx.save();
 try{
  if(scoped){ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.beginPath();}
  for(const [op,...a] of commands){
   if(op==='save'){ctx.save();depth++;}
   else if(op==='restore'){ctx.restore();depth--;}
   else if(op==='clip'||op==='setTransform')ctx[op](...a);
   else if(op==='drawImage')ctx.drawImage(assetImages.get(a[0]),...a.slice(1));
   else if(op==='fillText'||op==='strokeText')ctx[op](...a);
   else if(op==='font')ctx.font=canvasFont(a[0]);
   else if(Object.hasOwn(arity,op))ctx[op](...a);
   else ctx[op]=a[0];
  }
 }finally{
  if(scoped){while(depth>0){ctx.restore();depth--;}ctx.restore();ctx.beginPath();pathSizes.delete(id);}
 }
 if(!scoped)pathSizes.set(id,size);
}
  // END host.js
  let batches=0;
  return {reset, count:()=>batches,draw(id,commands){
    checkingCommand=0;
    try{draw(id,commands);batches++;}
    catch(e){
      const index=checkingCommand || (commands?.length>2500 ? 2501 : commands?.length);
      throw Error(e.message+' at draw command '+(index||1));
    }
  }};
}

function runtime({manifest,ids},fixture,renderer,check){
  const db=structuredCloneLocal(fixture.records||{}), user=fixture.user, config=fixture.config;
  const {collections={},access={}}=manifest;
  const contract=config?.contract, receipts=new Map(), ui=Object.create(null);
  const graphics=renderer(ids,fixture.assets||{}), handlers=[], timers=[];
  const isPlain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  let allowedViews=null, allowedActions=null;
  if(config?.roles!==undefined){
    check(isPlain(contract?.views)&&isPlain(contract?.actions),'Invalid role config');
    const roles=config.roles;
    const roleNames=isPlain(roles)?Object.keys(roles):[];
    check(isPlain(roles)&&roleNames.length>=1&&roleNames.length<=10&&Object.hasOwn(roles,'user'),'Invalid role config');
    const onJoin=config.on_join?.action;
    for(const name of roleNames){
      const spec=roles[name];
      check(/^[a-z][a-z0-9_]{0,31}$/.test(name)&&name!=='owner'&&name!=='agent'&&isPlain(spec),'Invalid role config');
      const specKeys=Object.keys(spec);
      check(specKeys.length===2&&Object.hasOwn(spec,'views')&&Object.hasOwn(spec,'actions'),'Invalid role config');
      for(const kind of ['views','actions']){
        const list=spec[kind];
        check(Array.isArray(list)&&list.length<=10&&new Set(list).size===list.length&&
          list.every(item=>typeof item==='string'&&Object.hasOwn(contract[kind],item)),'Invalid role config');
      }
      check(spec.views.length+spec.actions.length>0&&!spec.actions.includes(onJoin),'Invalid role config');
    }
  }
  if(user){
    const role=user.role??'user';
    if(config?.roles!==undefined){
      check(typeof role==='string'&&Object.hasOwn(config.roles,role),'Unknown player role');
      allowedViews=new Set(config.roles[role].views);
      allowedActions=new Set(config.roles[role].actions);
    } else {
      check(role==='user','Unknown player role');
    }
  }
  let sequence=0;
  const keys=new Set(Object.values(db).flat().map(r=>r.id));
  function nextId(){
    let id;
    do { id='local-'+(++sequence); } while(keys.has(id));
    keys.add(id);
    return id;
  }
  function structuredCloneLocal(v){return JSON.parse(JSON.stringify(v));}
  function validate(s,data){
    check(data && typeof data==='object' && !Array.isArray(data) &&
      (s.required||[]).every(k=>Object.hasOwn(data,k)), 'Missing required field');
    for(const [k,v] of Object.entries(data)){
      const f=s.properties[k];
      check(Object.hasOwn(s.properties,k) && (f.type==='integer'?Number.isSafeInteger(v):
        f.type==='number'?Number.isFinite(v):typeof v===f.type) &&
        !(v<f.minimum||v>f.maximum||v.length<f.minLength||v.length>f.maxLength) &&
        (!f.enum||f.enum.includes(v)), 'Invalid field '+k);
    }
  }
  function rows(name){
    check(Object.hasOwn(collections,name),'Unknown collection '+name);
    return db[name]??=[];
  }
  const pick=(r,fields)=>structuredCloneLocal({...r,data:Object.fromEntries(fields.filter(k=>Object.hasOwn(r.data,k)).map(k=>[k,r.data[k]]))});
  function save(name,row,values){
    const data={...row?.data,...values};
    validate(collections[name],data);
    if(!row){row={id:nextId(),revision:0};rows(name).push(row);}
    row.data=data;row.revision++;
    return row;
  }
  const data={};
  for(const op of ['create','get','list','update','delete'])data[op]=async(name,...args)=>{
    check(!user,'canary.data denied in /play');
    const list=rows(name), p=access[name];
    check(p,'Missing access policy');
    if(op==='list')return {records:list.map(r=>pick(r,p.read)),next:null};
    const row=list.find(r=>r.id===args[0]);
    if(op!=='create')check(row,'Missing record');
    if(op==='get')return pick(row,p.read);
    if(op==='create')check(p.create,'Create denied');
    else check(args.at(-1)?.revision===row.revision,'Revision conflict');
    if(op==='delete'){check(p.delete,'Delete denied');list.splice(list.indexOf(row),1);return {deleted:true};}
    const values=args[op==='create'?0:1];
    check(Object.keys(values).every(f=>p.write.includes(f)),'Write denied');
    return pick(save(name,row,values),p.read);
  };
  function scope(name){
    const c=contract.collections[name],p=access[name];
    check(c && p?.sharing==='local' && c.read.every(f=>p.read.includes(f)) &&
      c.write.every(f=>p.write.includes(f)),'Invalid player scope');
    const scoped=Object.values(c.where).some(v=>v?.participant===true);
    check(c.public_read ? !scoped && !c.write.length && !c.create : scoped,'Missing player filter');
    const where=Object.fromEntries(Object.entries(c.where).map(([k,v])=>[k,v?.participant===true?user.id:v]));
    return {...c,where,match:r=>Object.entries(where).every(([k,v])=>r.data[k]===v)};
  }
  function execute(name,input){
    const action=contract.actions[name], refs=new Map();
    check(action && Object.hasOwn(contract.actions,name),'Action denied');
    validate(action.input,input);
    function expr(v){
      if(!v||typeof v!=='object')return v;
      if(v.input)return input[v.input];
      if(v.field||v.meta){
        const [ref,k]=v.field||v.meta, {row,collection}=refs.get(ref);
        if(v.meta && ['id','revision'].includes(k))return row[k];
        check(v.field && scope(collection).read.includes(k),'Field denied');
        return row.data[k];
      }
      for(const key of ['add','subtract','multiply'])if(v[key]){
        const [a,b]=v[key].map(expr);
        return key==='add'?a+b:key==='subtract'?a-b:a*b;
      }
      throw Error('Unsupported expression');
    }
    for(const step of action.steps){
      if(step.op==='assert'){
        const a=expr(step.left),b=expr(step.right);
        check(({eq:a===b,neq:a!==b,gt:a>b,gte:a>=b,lt:a<b,lte:a<=b})[step.test]===true,'Assertion failed');
        continue;
      }
      const prior=refs.get(step.record), collection=prior?.collection||step.collection, c=scope(collection);
      check(!c.public_read,'Public views are read-only');
      let row;
      if(step.op==='get')row=rows(collection).find(r=>r.id===expr(step.id)&&c.match(r));
      else {
        const creating=step.op==='create';
        check(creating?c.create&&access[collection].create:step.op==='update'&&prior,'Mutation denied');
        const set=Object.fromEntries(Object.entries(step.set).map(([k,v])=>{
          check(c.write.includes(k) && !Object.hasOwn(c.where,k),'Write denied');
          return [k,expr(v)];
        }));
        row=save(collection,prior?.row,creating?{...set,...c.where}:set);
      }
      check(row && c.match(row),'Record outside player scope');
      refs.set(step.as,{row,collection});
    }
  }
  const users={
    async current(){check(user,'No player');return {user:structuredCloneLocal(user),app_id:'local'};},
    async requestId(){return 'request-'+(++sequence);},
    async view(name){
      const v=contract?.views[name];check(user&&v&&(!allowedViews||allowedViews.has(name)),'View denied');
      const c=scope(v.collection);
      check(v.fields.every(f=>c.read.includes(f)),'View denied');
      return {records:rows(v.collection).filter(c.match).slice(0,v.limit).map(r=>pick(r,v.fields)),next:null};
    },
    async act(name,input,id){
      check(user&&id&&name!==config.on_join?.action&&(!allowedActions||allowedActions.has(name)),'Action denied');
      if(!receipts.has(id)){
        const before=structuredCloneLocal(db);
        try{execute(name,input);}catch(e){for(const k of Object.keys(db))delete db[k];Object.assign(db,before);throw e;}
        receipts.set(id,{id,status:'succeeded'});
      }
      return users.receipt(id);
    },
    async receipt(id){check(user&&receipts.has(id),'Missing receipt');return structuredCloneLocal(receipts.get(id));}
  };
  if(user&&fixture.join&&config.on_join)execute(config.on_join.action,config.on_join.input);
  function clip(name){
    check(typeof name==='string'&&fixture.assets?.[name]?.content_type==='audio/mpeg','Unknown MP3 asset');
  }
  const audio={play:clip,set:clip,stop(name){if(name!==undefined)clip(name);},tone(){}};
  const canary={data,users,audio,on(fn){handlers.push(fn);},draw:graphics.draw,
    set(id,props){ui[id]={...ui[id],...props};},
    render(tree){
      const canvases=[];
      function walk(n){if(n?.tag==='canvas')canvases.push(n.attrs?.id);n?.children?.forEach(walk);}
      tree.forEach(walk);graphics.reset(canvases);
    }};
  const cancelled=new Set();
  function schedule(fn,repeat){
    const id=++sequence;
    const invoke=()=>{
      if(cancelled.has(id))return;
      if(repeat)timers.push(invoke);
      fn();
    };
    timers.push(invoke);
    return id;
  }
  Object.assign(globalThis,{canary,setTimeout:fn=>schedule(fn,false),setInterval:fn=>schedule(fn,true),
    clearTimeout:id=>cancelled.add(id),clearInterval:id=>cancelled.add(id)});
  return {event:e=>handlers.forEach(fn=>fn(e)),tick:()=>timers.shift()?.(),result:()=>({ui,batches:graphics.count()})};
}

function simulate(html,fixture={}){
  const app=typeof html==='string'?parse(html):{...html,ids:[]};
  if(app.nodes){
    function visit(node){
      if(node.tag==='canvas')app.ids.push(node.attrs.id);
      node.children?.forEach(visit);
    }
    app.nodes.forEach(visit);
  }
  const context=vm.createContext(Object.create(null),{codeGeneration:{strings:false,wasm:false},microtaskMode:'afterEvaluate'});
  const run=code=>vm.runInContext(code,context,{timeout:1000});
  run('const __sim=('+runtime+')('+JSON.stringify({manifest:app.manifest,ids:app.ids})+','+JSON.stringify(fixture)+','+renderer+','+check+')');
  run(app.source);
  for(const event of fixture.events||[])run('__sim.event('+JSON.stringify(event)+')');
  check(Number.isInteger(fixture.ticks??1) && (fixture.ticks??1)>=0 && (fixture.ticks??1)<=1000,'Invalid tick count');
  for(let i=0;i<(fixture.ticks??1);i++)run('__sim.tick()');
  return JSON.parse(run('JSON.stringify(__sim.result())'));
}
module.exports={simulate};
if(require.main===module){
  const [, , flag,file,scenario]=process.argv;
  check(flag==='--trusted'&&file,'Usage: node simulate.js --trusted app.html [fixture.json]. Only run your own trusted source.');
  const input=fs.readFileSync(file,'utf8');
  const result=simulate(file.endsWith('.json')?JSON.parse(input):input,scenario?JSON.parse(fs.readFileSync(scenario,'utf8')):{});
  setImmediate(()=>console.log(JSON.stringify(result,null,2)));
}
