#!/usr/bin/env node
'use strict';
// Supercanary localhost runner for hardened-v1 apps and games.
// Trusted local source only. Binds strictly to 127.0.0.1 with two isolated
// origins so browser CSP, OffscreenCanvas, WebAudio, and lockdown match production.
//
// Do not edit priv/mcp/skills/supercanary/scripts/play.js directly.
// Edit priv/local_runner/template.js and run: node scripts/build_local_runner.js

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const HOST_JS = "(() => {\n'use strict';\nconst root=document.getElementById('runtime-root'),status=document.getElementById('runtime-status');\n// Closed shadow tree keeps IDs/styles out of the platform renderer document.\nconst view=root.attachShadow({mode:'closed'}), nodes=new Map(), pending=new Map(), previews=new Map();\nconst assetURLs=new Map(), assetImages=new Map(), jsonAssets=new Map(), pathSizes=new Map(), assetFonts=new Set();\nconst nativeCanvases=new Map(), nativeImages=new Set(), nativeFonts=new Set(), fontBytes=new Map();\nconst canvasModes=new WeakMap();\nlet nativeSequence=0,nativeObserver,nativeResizeFrame=0;\nlet assetFontStyle;\nconst MAX_ASSET_PIXELS=runtimeConfig.nativeCanvas===true?33554432:16000000;\nconst MAX_TEXT_BATCH=1024, MAX_TEXT_SECOND=16384, MAX_TEXT_CALLS_BATCH=64, MAX_TEXT_CALLS_SECOND=1024;\nlet textUnits=0,textCalls=0,textWindow=0;\nconst MAX_DRAW_PIXELS=16000000, MAX_DRAW_PIXELS_SECOND=256000000;\nlet drawnPixels=0,drawWindow=0,jsonReplyBytes=0,jsonWindow=0;\nconst MAX_PIXELS=8388608, MAX_PATH=4096, MAX_PATHS=16384, MAX_PREVIEW_BYTES=16777216;\nfunction releasePreview(id){const p=previews.get(id);if(p){URL.revokeObjectURL(p.url);previews.delete(id);}}\nfunction releasePreviews(){for(const id of previews.keys())releasePreview(id);}\nfunction prunePreviews(){for(const [id,p] of previews)if(!p.target.isConnected||nodes.get(id)!==p.target||!p.target.contains(p.image))releasePreview(id);}\n// Playback only. No URLs, app-provided samples, audio graph handles or readback.\nconst audioBytes=new Map(), clips=new Map(), voices=new Set();\nlet context, activated=false, decodedBytes=0, decodeQueue=Promise.resolve();\nlet audioStart=0, audioCount=0;\nconst range=(min,max)=>n=>Number.isFinite(n)&&n>=min&&n<=max;\nconst levels={volume:range(0,1),pan:range(-1,1),lowpass:range(20,20000)};\nconst playbackRate=range(0.25,4);\nconst clipName=name=>typeof name==='string'&&(audioBytes.has(name)||declared(name,'audio/mpeg'));\n// One detached player. Only digest-verified, launch-bound media can supply src.\n// The worker receives disposable snapshots, never a DOM object or a URL.\nconst movies=new Map();\nlet movie=null,videoBusy=false,frameBusy=false,lastFrame=-Infinity,lastOpen=-Infinity;\nfunction closeMovie(){\n const v=movie;movie=null;\n if(!v)return;\n v.cancel?.();\n v.el.pause();v.el.removeAttribute('src');v.el.load();\n for(const n of [v.source,v.filter,v.pan,v.gain])n?.disconnect();\n}\nfunction videoAllowed(){\n return !dead&&runtimeConfig.nativeCanvas===true&&activated&&!document.hidden;\n}\nfunction safeSize(el){\n return range(1,4096)(el.videoWidth)&&range(1,4096)(el.videoHeight)&&el.videoWidth*el.videoHeight<=4194304;\n}\nfunction videoMetadata(v){\n return new Promise((resolve,reject)=>{\n  const finish=ok=>{\n   clearTimeout(timer);v.cancel=null;v.el.onloadedmetadata=v.el.onerror=null;\n   if(ok)resolve();else reject(Error('Video unavailable'));\n  };\n  const timer=setTimeout(()=>finish(false),10000);\n  v.cancel=()=>finish(false);\n  v.el.onerror=v.cancel;\n  v.el.onloadedmetadata=()=>finish(safeSize(v.el)&&range(0.001,86400)(v.el.duration));\n  v.el.src=movies.get(v.name);\n });\n}\nasync function playMovie(name,o){\n if(!declared(name,'video/')||!videoAllowed())throw Error();\n if(movie?.name!==name){\n  const now=performance.now();\n  if(now-lastOpen<500)throw Error();\n  lastOpen=now;closeMovie();\n  const v=movie={name,el:document.createElement('video')};\n  try{\n   await loadAsset(name);\n   if(movie!==v||!movies.has(name)||!videoAllowed())throw Error();\n   const ctx=openAudio();\n   v.el.playsInline=true;v.el.disableRemotePlayback=true;v.el.disablePictureInPicture=true;\n   v.el.preload='metadata';\n   v.source=ctx.createMediaElementSource(v.el);\n   v.filter=ctx.createBiquadFilter();v.filter.type='lowpass';v.filter.frequency.value=20000;\n   v.pan=ctx.createStereoPanner();v.gain=ctx.createGain();\n   v.source.connect(v.filter).connect(v.pan).connect(v.gain).connect(ctx.destination);\n   await videoMetadata(v);\n   if(movie!==v||!videoAllowed())throw Error();\n   v.el.onresize=()=>{if(movie===v&&!safeSize(v.el))closeMovie();};\n   v.el.onerror=()=>{if(movie===v)closeMovie();};\n  }catch(e){if(movie===v)closeMovie();throw e;}\n }\n const v=movie;\n if(o.offset!==undefined){\n  if(o.offset>v.el.duration)throw Error();\n  v.el.currentTime=o.offset;\n }\n if(o.loop!==undefined)v.el.loop=o.loop;\n if(o.playbackRate!==undefined)v.el.playbackRate=o.playbackRate;\n if(o.pan!==undefined)v.pan.pan.value=o.pan;\n if(o.lowpass!==undefined)v.filter.frequency.value=o.lowpass;\n if(o.volume!==undefined)v.gain.gain.value=o.volume;\n await v.el.play();\n if(movie!==v||!videoAllowed())throw Error();\n}\nasync function videoAction(m){\n const {op,name,options}=m.payload;\n const fail=()=>send({kind:'result',id:m.id,error:'Video unavailable'});\n const reply=(result,transfer)=>send({kind:'result',id:m.id,result},transfer);\n if(dead||runtimeConfig.nativeCanvas!==true)return fail();\n if(op==='stop'){closeMovie();return reply(null);}\n if(op==='pause'){movie?.el.pause();return reply(null);}\n if(op==='play'){\n  if(!videoAllowed()||videoBusy)return fail();\n  videoBusy=true;\n  try{await playMovie(name,options);return reply(null);}\n  catch{return fail();}finally{videoBusy=false;}\n }\n const v=movie,now=performance.now();\n if(!videoAllowed()||!v||frameBusy||now-lastFrame<1000/30||v.el.readyState<2||v.el.seeking||!safeSize(v.el))return reply(null);\n lastFrame=now;frameBusy=true;\n try{\n  const frame=await createImageBitmap(v.el);\n  if(movie!==v||!videoAllowed()||frame.width*frame.height>4194304){frame.close();return reply(null);}\n  reply(frame,[frame]);\n }catch{reply(null);}finally{frameBusy=false;}\n}\n\nfunction unlockAudio(){\n if(document.hidden||dead)return;\n activated=true;\n if(!context&&!audioBytes.size&&!runtimeConfig.audio)return;\n openAudio();\n}\nfunction openAudio(){\n try{\n  if(!context){\n   try{context=new AudioContext({sampleRate:48000});}\n   catch{context=new AudioContext();}\n  }\n  if(context.state==='suspended'||context.state==='interrupted')context.resume().catch(()=>{});\n  return context;\n }catch{return null;}\n}\nfunction releaseVoice(v){\n voices.delete(v);\n if(v.source){\n  v.source.onended=null;\n  try{v.source.stop();}catch{}\n }\n for(const node of [v.source,v.gain,v.pan,v.filter])node?.disconnect();\n}\nfunction stopAudio(name){\n for(const v of voices)if(name===undefined||name===v.name)releaseVoice(v);\n}\nfunction closeAudio(){\n stopAudio();clips.clear();audioBytes.clear();\n context?.close().catch(()=>{});\n}\ndocument.addEventListener('visibilitychange',()=>{\n if(worker&&!dead)send({kind:'event',event:'visibilitychange',id:'',hidden:document.hidden,value:'',checked:false,key:'',x:0,y:0});\n if(document.hidden){\n  activated=false;closeMovie();stopAudio();context?.suspend().catch(()=>{});\n }\n});\nfunction decoded(name,ctx){\n if(!clips.has(name)){\n  // Serialize decoding and cache failures as well. The server limits each\n  // MPEG-1 Layer III stream to 120 seconds. Bound retained PCM independently.\n  const task=decodeQueue.then(async()=>{\n   // Remove cancelled jobs before settling so a replay never sees a stale promise.\n   const wanted=()=>!dead&&audioBytes.has(name)&&Array.from(voices).some(v=>v.name===name);\n   const cancel=()=>{if(clips.get(name)===task)clips.delete(name);return null;};\n   if(!wanted())return cancel();\n   const buffer=await ctx.decodeAudioData(audioBytes.get(name).slice().buffer);\n   if(!wanted())return cancel();\n   const size=buffer.numberOfChannels*buffer.length*4;\n   if(dead||!range(1,2)(buffer.numberOfChannels)||!range(0.001,121)(buffer.duration)||\n      !range(1,96*1024*1024-decodedBytes)(size))throw Error();\n   decodedBytes+=size;\n   return buffer;\n  });\n  decodeQueue=task.then(()=>{},()=>{});\n  clips.set(name,task);\n }\n return clips.get(name);\n}\nfunction adjustVoice(v,o){\n for(const key of [...Object.keys(levels),\"playbackRate\"])if(Object.hasOwn(o,key))v.levels[key]=o[key];\n if(!v.gain)return;\n for(const [key,param] of [['volume',v.gain.gain],['pan',v.pan.pan],['lowpass',v.filter.frequency],['playbackRate',v.source.playbackRate]]){\n  if(!Object.hasOwn(o,key))continue;\n  const now=context.currentTime;\n  param.cancelScheduledValues(now);\n  param.setValueAtTime(param.value,now);\n  param.linearRampToValueAtTime(o[key],now+(o.fade??0.01));\n }\n}\nasync function startVoice(v,o,ctx){\n try{\n  // Wait only after validation, activation and voice admission. Stop and\n  // visibility changes remove pending voices just like playing ones.\n  if(v.name!==null&&runtimeConfig.lazy&&!audioBytes.has(v.name)){\n   await loadAsset(v.name);\n   if(!voices.has(v))return;\n  }\n  const buffer=v.name===null?null:await decoded(v.name,ctx);\n  if(!voices.has(v))return;\n  if(dead||document.hidden||ctx.state==='closed'||(v.name!==null&&(!buffer||(o.offset??0)>=buffer.duration)))return releaseVoice(v);\n  const src=v.source=buffer?ctx.createBufferSource():ctx.createOscillator();\n  const offset=o.offset??0;\n  if(buffer){\n   src.buffer=buffer;src.playbackRate.value=v.levels.playbackRate;src.loop=o.loop??false;\n   if(src.loop){\n    src.loopStart=offset;\n    src.loopEnd=Math.min(buffer.duration,offset+(o.duration??buffer.duration));\n   }\n  }\n  else{src.type=o.wave??'sine';src.frequency.value=o.frequency;}\n  v.gain=ctx.createGain();v.gain.gain.value=0;\n  v.pan=ctx.createStereoPanner();v.filter=ctx.createBiquadFilter();v.filter.type='lowpass';\n  v.filter.frequency.value=v.levels.lowpass;\n  v.pan.pan.value=v.levels.pan;\n  src.connect(v.filter).connect(v.pan).connect(v.gain).connect(ctx.destination);\n  const duration=buffer?Math.min(o.duration??Infinity,buffer.duration-offset):o.duration;\n  const ramp=src.loop?0.01:Math.min(0.01,duration/2);\n  v.gain.gain.setValueAtTime(0,ctx.currentTime);\n  v.gain.gain.linearRampToValueAtTime(v.levels.volume,ctx.currentTime+ramp);\n  src.onended=()=>releaseVoice(v);\n  if(buffer)src.start(0,o.offset??0);\n  else src.start();\n  if(!src.loop&&o.duration!==undefined)src.stop(ctx.currentTime+o.duration);\n }catch{releaseVoice(v);}\n}\nfunction audioCommand(m){\n const o=m.options;\n if(m.op==='stop'&&shape(m,{kind:string,op:string},{name:clipName}))return stopAudio(m.name);\n const play=m.op==='play'&&shape(m,{kind:string,op:string,name:clipName,options:plain})&&\n  shape(o,{}, {...levels,playbackRate,loop:x=>typeof x==='boolean',offset:range(0,120),duration:range(0.001,120)});\n const tone=m.op==='tone'&&shape(m,{kind:string,op:string,options:plain})&&\n  shape(o,{frequency:range(20,16000),duration:range(0.001,5)},{...levels,wave:x=>['sine','triangle','square','sawtooth'].includes(x)});\n const set=m.op==='set'&&shape(m,{kind:string,op:string,name:clipName,options:plain})&&\n  shape(o,{}, {...levels,playbackRate,fade:range(0,5)});\n if(!play&&!tone&&!set)throw Error('Invalid audio');\n if(!activated||document.hidden)return;\n const now=performance.now();\n if(now-audioStart>=1000){audioCount=0;audioStart=now;}\n if(++audioCount>48)return;\n if(set){\n  for(const v of voices)if(v.name===m.name)adjustVoice(v,o);\n  return;\n }\n if(voices.size>=16)return;\n const ctx=context||openAudio();\n if(!ctx)return;\n const v={name:tone?null:m.name,levels:{playbackRate:o.playbackRate??1,volume:o.volume??(tone?0.1:1),pan:o.pan??0,lowpass:o.lowpass??20000}};\n voices.add(v);startVoice(v,o,ctx);\n}\nfunction prepareAssets(){\n installAssets(runtimeConfig.assets||{});\n}\nfunction installAssets(batch){\n let assetBytes=0;\n if(Object.keys(batch).length>128)throw Error('Invalid asset');\n const fonts=assetFontStyle||document.createElement('style');fonts.nonce=style.nonce;\n for(const [name,asset] of Object.entries(batch)){\n  if(!/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(name)||['canary','constructor','prototype','__proto__'].includes(name.toLowerCase()))throw Error('Invalid asset');\n  let bytes;\n  if(runtimeConfig.delivery){\n   bytes=new Uint8Array(asset.buffer);\n   if(asset.type.startsWith('font/')){\n    let raw='';\n    for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));\n    asset.content=btoa(raw);\n   }\n  }else{\n  if(typeof asset.content!=='string'||asset.content.length>1398104||asset.content.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(asset.content))throw Error('Invalid asset');\n  bytes=Uint8Array.from(atob(asset.content),c=>c.charCodeAt(0));\n  }\n  assetBytes+=bytes.length;\n  if(['video/mp4','video/webm'].includes(asset.type)){\n   if(!declared(name,asset.type)||runtimeConfig.nativeCanvas!==true||!bytes.length||bytes.length>20971520)throw Error('Invalid asset');\n   movies.set(name,URL.createObjectURL(new Blob([bytes],{type:asset.type})));continue;\n  }\n  if(asset.type==='application/octet-stream'){\n   if(!runtimeConfig.lazy||!declared(name,asset.type)||bytes.length<1||bytes.length>4194304)throw Error('Invalid asset');\n   binaryAssets.set(name,bytes.buffer);continue;\n  }\n  if(!bytes.length||bytes.length>1048576||assetBytes>2097152)throw Error('Invalid asset');\n  if(['image/png','image/jpeg','image/webp'].includes(asset.type)){\n   assetURLs.set(name,URL.createObjectURL(new Blob([bytes],{type:asset.type})));\n  }else if(asset.type==='audio/mpeg'){\n   audioBytes.set(name,bytes);\n  }else if(asset.type==='application/json'){\n   if(bytes.length>262144)throw Error('Invalid asset');\n   const jsonText=new TextDecoder('utf-8',{fatal:true}).decode(bytes);\n   // Bound nesting before JSON.parse, including hostile/corrupt runtime metadata.\n   let depth=0,quoted=false,escaped=false;\n   for(const ch of jsonText){if(quoted){if(escaped)escaped=false;else if(ch==='\\\\')escaped=true;else if(ch==='\"')quoted=false;}else if(ch==='\"')quoted=true;else if(ch==='{'||ch==='['){if(++depth>32)throw Error('Invalid asset');}else if(ch==='}'||ch===']')depth--;}\n   const data=JSON.parse(jsonText);let items=0;\n   function check(v){if(++items>12000)throw Error('Invalid asset');if(v&&typeof v==='object'){for(const k of Object.keys(v)){if(['__proto__','constructor','prototype'].includes(k))throw Error('Invalid asset');check(v[k]);}}else if(typeof v==='number'&&(!Number.isFinite(v)||(Number.isInteger(v)&&!Number.isSafeInteger(v))))throw Error('Invalid asset');}\n   if(!data||typeof data!=='object')throw Error('Invalid asset');check(data);jsonAssets.set(name,{data,bytes:bytes.length});\n  }else if(['font/ttf','font/otf','font/woff','font/woff2'].includes(asset.type)){\n   if(!/^[A-Za-z0-9+/]*={0,2}$/.test(asset.content))throw Error('Invalid asset');\n   if(assetFonts.size>=16)throw Error('Invalid asset');\n   assetFonts.add(name);if(runtimeConfig.nativeCanvas===true)fontBytes.set(name,bytes);\n   fonts.textContent+='@font-face{font-family:\"'+name+'\";src:url(data:'+asset.type+';base64,'+asset.content+');font-display:swap;}';\n  }else throw Error('Invalid asset');\n }\n if(!assetFontStyle){assetFontStyle=fonts;document.head.append(fonts);}\n}\nlet decodedPixels=0;\nasync function decodeAssets(only){\n for(const [name,url] of assetURLs){\n  if(only&&only!==name)continue;\n  if(dead)return;const image=new Image();assetImages.set(name,image);image.decoding='async';image.src=url;\n  let timer;try{await Promise.race([image.decode(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Invalid asset')),15000);})]);}finally{clearTimeout(timer);}\n  if(dead)return;const w=image.naturalWidth,h=image.naturalHeight;decodedPixels+=w*h;\n  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>4096||h>4096||w*h>4194304||decodedPixels>MAX_ASSET_PIXELS)throw Error('Invalid asset');\n }\n for(const name of assetFonts){\n  if(only&&only!==name)continue;\n  if(dead)return;\n  let timer;\n  try{\n   const faces=await Promise.race([document.fonts.load('16px \"'+name+'\"'),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Invalid asset')),15000);})]);\n   if(!faces.length||faces.some(face=>face.status!=='loaded'))throw Error('Invalid asset');\n  }finally{clearTimeout(timer);}\n }\n}\nfunction setAsset(el,name){if(el.tagName!=='IMG'||!assetURLs.has(name))throw Error('Invalid asset');el.src=assetURLs.get(name);}\n// Keep network and launch authority in the parent. Only sealed aliases can\n// leave this renderer. Every byte is verified before the usual type checks.\nconst binaryAssets=new Map(),binaryRequests=new Set();\nconst lazyPending=new Map(), lazyQueue=[], lazyLoaded=new Set();\nlet lazyActive=0, lazyWaiters=0;\nfunction declared(name,type){\n return runtimeConfig.lazy&&typeof name==='string'&&Object.hasOwn(runtimeConfig.expected,name)&&\n   runtimeConfig.expected[name].content_type.startsWith(type);\n}\nfunction pumpAssets(){\n while(!dead&&lazyActive<4&&lazyQueue.length){\n  const name=lazyQueue.shift(), job=lazyPending.get(name);\n  ++lazyActive;\n  // Match lazy-design.js plus five seconds for transfer and verification.\n  const mib=Math.ceil(runtimeConfig.expected[name].size/1048576);\n  job.timer=setTimeout(deliveryFailed,25000+10000*(mib-1));\n  parent.postMessage({channel:'canary-asset-request',nonce:runtimeConfig.delivery,name},runtimeConfig.parent);\n }\n}\nfunction loadAsset(name){\n if(lazyLoaded.has(name))return Promise.resolve();\n if(!lazyPending.has(name)){\n  const job={};\n  job.promise=new Promise((resolve,reject)=>{job.resolve=resolve;job.reject=reject;});\n  lazyPending.set(name,job);lazyQueue.push(name);pumpAssets();\n }\n return lazyPending.get(name).promise;\n}\nfunction cancelAssets(){\n if(!runtimeConfig.lazy)return;\n removeEventListener('message',receiveAsset);\n for(const job of lazyPending.values()){clearTimeout(job.timer);job.reject(Error('Stopped'));}\n lazyPending.clear();lazyQueue.length=0;waitingDraws.clear();\n}\nasync function receiveAsset(e){\n if(dead||e.source!==parent||e.origin!==runtimeConfig.parent||e.data?.channel!=='canary-asset'||e.data.nonce!==runtimeConfig.delivery)return;\n const {name,buffer}=e.data,job=lazyPending.get(name);\n if(!job?.timer||job.processing)return;\n job.processing=true;\n if(!buffer)return deliveryFailed();\n try{\n  const expected=runtimeConfig.expected[name];\n  if(!(buffer instanceof ArrayBuffer)||buffer.byteLength!==expected.size)throw Error();\n  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',buffer));\n  if(Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('')!==expected.digest)throw Error();\n  if(dead)return;\n  installAssets({[name]:{type:expected.content_type,buffer}});\n  await decodeAssets(name);\n  if(dead)return;\n  clearTimeout(job.timer);lazyPending.delete(name);lazyLoaded.add(name);--lazyActive;\n  job.resolve();pumpAssets();\n }catch{stop('Invalid asset','invalid_asset');}\n}\nfunction startLazy(){\n const entries=Object.entries(runtimeConfig.expected);\n let total=0;\n if(!runtimeConfig.delivery||entries.length>128)throw Error('Invalid asset');\n for(const [name,a] of entries){\n  if(!/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(name)||!Number.isInteger(a.size)||a.size<1||a.size>(['video/mp4','video/webm'].includes(a.content_type)?20971520:a.content_type==='application/octet-stream'?4194304:1048576)||\n     (total+=a.size)>52428800||!/^[0-9a-f]{64}$/.test(a.digest))throw Error('Invalid asset');\n }\n addEventListener('message',receiveAsset);\n // Initial markup and CSS are the first consumers. Do not wait for them\n // before starting the worker or load other sprites, maps and fonts.\n prepareAssets();\n for(const [name,a] of entries){\n  if(a.content_type.startsWith('font/')&&new RegExp('(^|[^a-z0-9_-])'+name+'([^a-z0-9_-]|$)','i').test(runtimeConfig.css))\n   loadAsset(name).catch(()=>{});\n }\n boot();\n}\nfunction afterAssets(names,run){\n if(++lazyWaiters>128)throw Error('Message limit');\n Promise.all(names.map(loadAsset)).then(()=>{\n  --lazyWaiters;if(!dead)run();\n }).catch(error=>{if(!dead)stop(diagnostic(error),'invalid_asset');});\n}\nconst imageTargets=new WeakMap();\nfunction displayAsset(el,name){\n if(el.tagName!=='IMG')throw Error('Invalid asset');\n imageTargets.set(el,name);\n if(declared(name,'image/')&&!lazyLoaded.has(name)){\n  el.removeAttribute('src');\n  return afterAssets([name],()=>{if(el.isConnected&&imageTargets.get(el)===name)setAsset(el,name);});\n }\n setAsset(el,name);\n}\n// Preserve drawing order across a cold cache miss. Never retain arbitrary\n// amounts of worker messages or delay trusted gestures and data operations.\nconst waitingDraws=new Map();\nlet queuedCommands=0,queuedChars=0;\nfunction drawWithAssets(id,commands){\n if(commands.length>2500)throw Error('Invalid drawing');\n const missing=new Set(),el=nodes.get(id);\n for(const c of commands){\n  if(!Array.isArray(c)||typeof c[1]!=='string')continue;\n  if(c[0]==='drawImage'&&declared(c[1],'image/')&&!lazyLoaded.has(c[1]))missing.add(c[1]);\n  if(c[0]==='font'){\n   const name=c[1].split(' ')[1];\n   if(declared(name,'font/')&&!lazyLoaded.has(name))missing.add(name);\n  }\n }\n if(!missing.size&&!waitingDraws.has(id))return draw(id,commands);\n const chars=JSON.stringify(commands).length;\n if(!el||el.tagName!=='CANVAS'||(queuedCommands+=commands.length+1)>40000||(queuedChars+=chars)>2097152)throw Error('Graphics budget exceeded');\n const queue=waitingDraws.get(id)||[];\n waitingDraws.set(id,queue);\n const batch={el,commands,chars,ready:false};queue.push(batch);\n afterAssets([...missing],()=>{\n  batch.ready=true;\n  while(queue[0]?.ready){\n   const item=queue.shift();\n   queuedCommands-=item.commands.length+1;queuedChars-=item.chars;\n   if(nodes.get(id)===item.el)draw(id,item.commands);\n  }\n  if(!queue.length)waitingDraws.delete(id);\n });\n}\n// Transfer ownership exactly once. No URLs, media decoders or repeated copies.\nfunction readBytes(m){\n const name=m.payload.name;\n if(!declared(name,'application/octet-stream')||binaryRequests.has(name))\n  return send({kind:'result',id:m.id,error:'Unknown or already delivered binary asset'});\n binaryRequests.add(name);\n afterAssets([name],()=>{\n  const buffer=binaryAssets.get(name);\n  if(!buffer)throw Error('Invalid asset');\n  binaryAssets.delete(name);\n  send({kind:'result',id:m.id,result:buffer},[buffer]);\n });\n}\nfunction readJSON(m){\n const name=m.payload.name;\n if(declared(name,'application/json')&&!lazyLoaded.has(name))return afterAssets([name],()=>readJSON(m));\n const asset=jsonAssets.get(name);const now=performance.now();if(now-jsonWindow>=1000){jsonWindow=now;jsonReplyBytes=0;}\n if(!asset)send({kind:'result',id:m.id,error:'Unknown JSON asset'});\n else if(jsonReplyBytes+asset.bytes>1048576)send({kind:'result',id:m.id,error:'JSON asset read budget exceeded'});\n else{jsonReplyBytes+=asset.bytes;send({kind:'result',id:m.id,result:asset.data});}\n}\n/* PDF_RENDERER */\nconst tags=new Set('main section article header footer nav aside div span p h1 h2 h3 h4 h5 h6 ul ol li dl dt dd strong em b i small code pre br hr label button input textarea select option form table thead tbody tfoot tr th td figure figcaption canvas img fieldset legend details summary progress meter time mark blockquote kbd s u sup sub optgroup output'.split(' '));\nconst attrs=new Set('data-review-send data-file-drop data-transfer-result id class title role aria-label aria-live aria-describedby aria-labelledby aria-hidden hidden disabled required readonly multiple checked selected open value placeholder maxlength minlength min max step rows cols colspan rowspan name for width height tabindex'.split(' '));\nconst SVG_NS='http://www.w3.org/2000/svg';\nconst svgTags=new Set('g path circle ellipse rect line polyline polygon'.split(' '));\nconst svgRootAttrs=new Set('viewBox id class width height role aria-label aria-hidden focusable preserveAspectRatio fill stroke stroke-width stroke-linecap stroke-linejoin opacity'.split(' '));\nconst svgCommonAttrs=new Set('id class fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray fill-rule clip-rule opacity fill-opacity stroke-opacity transform aria-hidden'.split(' '));\nconst svgGeomAttrs={path:['d'],circle:['cx','cy','r'],ellipse:['cx','cy','rx','ry'],rect:['x','y','width','height','rx','ry'],line:['x1','y1','x2','y2'],polyline:['points'],polygon:['points']};\nconst svgNumRe=/^-?(?:\\d+(?:\\.\\d{1,4})?|\\.\\d{1,4})$/,svgPosRe=/^(?:\\d+(?:\\.\\d{1,4})?|\\.\\d{1,4})$/;\nconst svgParRe=/^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:[ \\t\\r\\n]+(?:meet|slice))?)$/;\nconst svgTransformArity={translate:[1,2],scale:[1,2],rotate:[1,3],skewX:[1],skewY:[1],matrix:[6]};\nfunction svgCoord(v){return svgNumRe.test(v)&&Math.abs(Number(v))<=10000;}\nfunction svgSize(v){return svgPosRe.test(v)&&Number(v)<=2048;}\nfunction svgPosSize(v){return svgSize(v)&&Number(v)>0;}\nfunction svgOpacity(v){return svgPosRe.test(v)&&Number(v)<=1;}\n\n// Keep empty fields so leading, trailing and repeated commas fail validation.\nconst svgSeparator=/[ \\t\\r\\n]*,[ \\t\\r\\n]*|[ \\t\\r\\n]+/;\nconst svgLeadingSeparator=new RegExp('^(?:'+svgSeparator.source+')');\nfunction svgList(v){return v.trim().split(svgSeparator);}\nfunction svgTransform(v){\n if(v.length>256)return false;\n let rest=v.trim();\n for(let calls=0;calls<8;calls++){\n  const call=/^(translate|scale|rotate|skewX|skewY|matrix)\\(([^()]*)\\)/.exec(rest);\n  if(!call)return false;\n  const args=svgList(call[2]);\n  if(!svgTransformArity[call[1]].includes(args.length)||!args.every(svgCoord))return false;\n  rest=rest.slice(call[0].length);\n  if(!rest)return true;\n  const sep=svgLeadingSeparator.exec(rest);\n  if(!sep)return false;\n  rest=rest.slice(sep[0].length);\n }\n return false;\n}\n\n// Validate complete argument groups, including implicit repeats and compact arc flags.\n// n = coordinate/angle, r = nonnegative radius, f = one binary flag.\nconst svgPathArgs={M:'nn',L:'nn',H:'n',V:'n',C:'nnnnnn',S:'nnnn',Q:'nnnn',T:'nn',A:'rrnffnn'};\nfunction svgPath(v){\n let rest=v.trim();\n if(!/^[Mm]/.test(rest))return false;\n let group,prev;\n while(rest){\n  if(/^[a-zA-Z]/.test(rest)){\n   const cmd=rest[0].toUpperCase();\n   rest=rest.slice(1).trimStart();\n   prev=null;\n   if(cmd==='Z'){group=null;continue;}\n   group=svgPathArgs[cmd];\n  }\n  if(!group)return false;\n  for(const kind of group){\n   if(prev){\n    const sep=svgLeadingSeparator.exec(rest);\n    if(sep)rest=rest.slice(sep[0].length);\n    else if(prev!=='f'&&!/^[+.-]/.test(rest))return false;\n   }\n   const token=(kind==='f'?/^[01]/:/^[+-]?(?:\\d+(?:\\.\\d{1,4})?|\\.\\d{1,4})/).exec(rest);\n   if(!token)return false;\n   const value=token[0].replace(/^\\+/,'');\n   if(kind==='r'?!svgSize(value):!svgCoord(value))return false;\n   rest=rest.slice(token[0].length);\n   prev=kind;\n  }\n  // Whitespace may precede a command or separate two groups of numbers.\n  if(/^[ \\t\\r\\n]+[a-zA-Z]/.test(rest))rest=rest.trimStart();\n }\n return true;\n}\nconst svgColors=new Set('none transparent currentcolor aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'.split(' '));\nfunction svgColor(v){\n if(svgColors.has(v.toLowerCase())||/^#(?:[\\da-f]{3,4}|[\\da-f]{6}|[\\da-f]{8})$/i.test(v))return true;\n const match=/^(rgb|rgba|hsl|hsla)\\(([0-9.,+\\- \\t\\r\\n%/]{1,80})\\)$/i.exec(v);\n if(!match)return false;\n const body=match[2],legacy=body.includes(',');\n let parts;\n if(legacy)parts=body.split(',').map(x=>x.trim());\n else{\n  const [channels,alpha,...extra]=body.split('/');\n  if(extra.length)return false;\n  parts=channels.trim().split(/[ \\t\\r\\n]+/);\n  if(parts.length!==3)return false;\n  if(alpha!==undefined)parts.push(alpha.trim());\n }\n if(![3,4].includes(parts.length)||!parts.every(x=>/^[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)%?$/.test(x)))return false;\n const units=parts.slice(0,3).map(x=>x.endsWith('%'));\n if(/^hsl/i.test(match[1]))return !units[0]&&units[1]&&units[2];\n return !legacy||units.every(x=>x===units[0]);\n}\nfunction validSvgAttr(tag,k,v){\n if(!string(v))return false;\n if(k!=='class'&&k!=='aria-label'&&/[^\\x20-\\x7e\\t\\r\\n]/.test(v))return false;\n const ok=tag==='svg'?svgRootAttrs.has(k):(svgCommonAttrs.has(k)||(svgGeomAttrs[tag]||[]).includes(k));\n if(!ok)return false;\n if(tag==='svg'&&k==='viewBox'){const a=svgList(v);return a.length===4&&svgCoord(a[0])&&svgCoord(a[1])&&svgPosSize(a[2])&&svgPosSize(a[3]);}\n if(tag==='svg'&&(k==='width'||k==='height'))return /^\\d{1,4}$/.test(v)&&Number(v)<=2048;\n if(tag==='svg'&&k==='role')return ['img','presentation','none'].includes(v);\n if(tag==='svg'&&k==='focusable')return ['true','false'].includes(v);\n if(tag==='svg'&&k==='preserveAspectRatio')return svgParRe.test(v);\n if(k==='id')return /^[a-zA-Z][\\w-]{0,63}$/.test(v);\n if(k==='class'||k==='aria-label')return new TextEncoder().encode(v).length<=4000;\n if(k==='aria-hidden')return ['true','false'].includes(v);\n if(k==='fill'||k==='stroke')return svgColor(v);\n if(['stroke-width','r','rx','ry','width','height'].includes(k))return svgSize(v);\n if(['cx','cy','x','y','x1','y1','x2','y2'].includes(k))return svgCoord(v);\n if(['opacity','fill-opacity','stroke-opacity'].includes(k))return svgOpacity(v);\n if(k==='stroke-linecap')return ['butt','round','square'].includes(v);\n if(k==='stroke-linejoin')return ['miter','round','bevel'].includes(v);\n if(k==='fill-rule'||k==='clip-rule')return ['nonzero','evenodd'].includes(v);\n if(k==='stroke-dasharray'){if(v==='none')return true;const parts=svgList(v);return parts.length>0&&parts.length<=16&&parts.every(svgSize);}\n if(k==='transform')return svgTransform(v);\n if(tag==='path'&&k==='d')return svgPath(v);\n if((tag==='polyline'||tag==='polygon')&&k==='points'){\n  const parts=svgList(v);\n  if(parts.length<(tag==='polygon'?6:4)||parts.length%2!==0)return false;\n  return parts.every(x=>x.startsWith('+')?svgPosRe.test(x.slice(1))&&svgCoord(x.slice(1)):svgCoord(x));\n }\n return false;\n}\nconst actions=new Set('watch_control user_request_id user_sign_in user_context user_view user_action user_receipt list get create update delete read write complete launch_context share_ready state_load state_save api_call api_download ai_generate configure calendar_export export mail_list mail_message mail_compose mail_send approval_review_link approval_send review_request review_list link_request link_list link_revoke website_sites website_add website_remove website_report'.split(' '));\nlet dead=false,seq=0,lastRequest=0,count=0,start=Date.now(),worker,picker,pickerControls,pickerGesture=0,droppedFiles=null,reviewGesture=0,pickerTarget=null,transferSlot=null;\nconst plain=x=>x&&Object.getPrototypeOf(x)===Object.prototype;\nconst keys=(x,a)=>plain(x)&&Object.keys(x).every(k=>a.includes(k));\nconst string=x=>typeof x==='string'&&x.length<=4000;\n// Worker code (including the SDK and its prototypes) is hostile. Validate in\n// this separate realm before touching the DOM or forwarding to the parent.\n// This bounds processing AFTER structured clone, not the browser's allocation.\nfunction messageData(value){\n const seen=new Set();let items=0,characters=0;\n function visit(v,depth){\n  if(++items>12000||depth>64)throw Error('Message limit');\n  if(typeof v==='string'){characters+=v.length;if(characters>131072)throw Error('Message limit');return;}\n  if(v===null||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v)))return;\n  if(typeof v!=='object'||(!Array.isArray(v)&&!plain(v)))throw Error('Invalid message data');\n  if(seen.has(v))throw Error('Invalid message data');seen.add(v);\n  const names=Reflect.ownKeys(v),array=Array.isArray(v);\n  if(names.length>12000||items+names.length>12001)throw Error('Message limit');\n  if(array&&(v.length>12000||names.length!==v.length+1))throw Error('Invalid message data');\n  for(const name of names){\n   if(array&&name==='length')continue;\n   if(typeof name!=='string'||['__proto__','prototype','constructor'].includes(name))throw Error('Invalid message data');\n   if(array&&(!/^(0|[1-9][0-9]*)$/.test(name)||Number(name)>=v.length))throw Error('Invalid message data');\n   const d=Object.getOwnPropertyDescriptor(v,name);\n   if(!d.enumerable||!Object.hasOwn(d,'value'))throw Error('Invalid message data');\n   characters+=name.length;if(characters>131072)throw Error('Message limit');\n   visit(d.value,depth+1);\n  }\n  seen.delete(v);\n }\n visit(value,0);\n // Safe only after the bounded walk rejected hooks, exotic objects and cycles.\n if(new TextEncoder().encode(JSON.stringify(value)).length>131072)throw Error('Message limit');\n}\nconst integer=x=>Number.isSafeInteger(x)&&x>=0;\nconst nullable=check=>x=>x===null||check(x);\nconst text=x=>typeof x==='string';\nfunction shape(value,required,optional={}){\n return plain(value)&&Object.keys(required).every(k=>Object.hasOwn(value,k))&&\n  Object.keys(value).every(k=>Object.hasOwn(required,k)?required[k](value[k]):Object.hasOwn(optional,k)&&optional[k](value[k]));\n}\nconst reference={collection:string,id:string};\nconst condition=nullable(v=>shape(v,{field:string,values:x=>Array.isArray(x)&&x.length>0&&x.length<=20}));\nconst strings=x=>Array.isArray(x)&&x.every(string);\nfunction payloadValid(action,p){\n if(!plain(p))return false;\n switch(action){\n  case 'watch_control':return shape(p,{enabled:x=>typeof x==='boolean'});\n  case 'video':return p.op==='play'?\n   shape(p,{op:string,name:string,options:o=>shape(o,{}, {...levels,playbackRate,loop:x=>typeof x==='boolean',offset:range(0,86400)})}):\n   shape(p,{op:v=>['pause','stop','frame'].includes(v)});\n  case 'asset_bytes':case 'asset_json':case 'native_image':case 'native_font':return shape(p,{name:string});\n  case 'native_acquire':return shape(p,{id:string,type:x=>['2d','webgl2'].includes(x)});\n  case 'user_sign_in':case 'user_request_id':case 'user_context':return shape(p,{});\n  case 'user_view':return shape(p,{name:string},{after:nullable(string)});\n  case 'user_action':return shape(p,{action:string,input:plain,request_id:string});\n  case 'user_receipt':return shape(p,{id:string});\n  case 'read':case 'launch_context':case 'state_load':case 'export':case 'configure':\n  case 'mail_compose':case 'website_sites':case 'link_list':case 'approval_pick':case 'secure_messages_open':case 'transfer_open':return shape(p,{});\n  case 'list':return shape(p,{collection:string},{attribution:x=>typeof x==='boolean',limit:x=>integer(x)&&x>=1&&x<=100,after:nullable(string),date:string,month:string,appointment_id:nullable(string)});\n  case 'get':return shape(p,reference,{attribution:x=>typeof x==='boolean'});\n  case 'create':return shape(p,{collection:string,data:plain});\n  case 'update':return shape(p,{collection:string,data:plain,revision:integer},{id:string});\n  case 'delete':return shape(p,{...reference,revision:integer});\n  case 'state_save':return shape(p,{data:plain,revision:integer});\n  case 'share_ready':return shape(p,{ready:x=>typeof x==='boolean'});\n  case 'write':return shape(p,{revision:string,changes:x=>Array.isArray(x)&&x.every(c=>shape(c,{row:integer,column:integer,value:v=>v===null||['string','number','boolean'].includes(typeof v)}))});\n  // Completion results and API inputs are application data, not routing authority.\n  // Their schema and permissions are enforced again by the server.\n  case 'complete':return true;\n  case 'api_call':case 'api_download':return shape(p,{connection:string,operation:string,input:plain},{request_id:string});\n  case 'ai_generate':return shape(p,{instructions:x=>text(x)&&x.length>0&&x.length<=10000,input:x=>text(x)&&x.length>0&&x.length<=10000});\n  case 'mail_list':return shape(p,{},{folder:string,before:nullable(string)});\n  case 'mail_message':return shape(p,{uid:string,epoch:string},{folder:string});\n  case 'mail_send':return shape(p,{to:string,subject:string,body:text,token:string},{in_reply_to:string});\n  case 'website_add':return shape(p,{hostname:string});\n  case 'website_remove':return shape(p,{id:string});\n  case 'website_report':return shape(p,{id:string,days:x=>[1,7,30,365].includes(x)});\n  case 'file_pick':return shape(p,{},{multiple:x=>typeof x==='boolean'});\n  case 'pdf_open':return shape(p,{id:string,target:string},{access:x=>shape(x,{view:string,record:string,field:string})});\n  case 'pdf_render':return shape(p,{handle:string,page:integer,scale:x=>typeof x==='number',x:x=>typeof x==='number',y:x=>typeof x==='number'});\n  case 'pdf_close':return shape(p,{handle:string});\n  case 'file_preview':return shape(p,{id:string,target:string});\n  case 'canvas_upload':return shape(p,{id:string,name:string});\n  case 'file_download':case 'approval_download':case 'approval_send':case 'approval_review_link':case 'calendar_export':case 'link_revoke':return shape(p,{id:string});\n  case 'review_list':return shape(p,{},{after:nullable(string)});\n  case 'review_request':return shape(p,{...reference,revision:integer},{title_field:nullable(string),description_field:nullable(string),file_field:nullable(string),file_fields:x=>strings(x)&&x.length<=10});\n  case 'link_request':return shape(p,{root:x=>shape(x,reference),records:x=>Array.isArray(x)&&x.length>0&&x.length<=50&&x.every(r=>shape(r,{...reference,read:strings},{write:strings,values:plain,via:string,files:strings,upload:x=>typeof x==='boolean',edit_when:condition}))},{label:string,days:integer,max_files:integer,max_bytes:integer,archive_when:condition,allowed_types:strings});\n  // Adding a forwarding capability without its schema must fail closed.\n  default:return !actions.has(action); // Unknown actions only get an unsupported result.\n }\n}\nconst send=(m,transfer=[])=>{if(!dead)worker.postMessage(m,transfer);};\nfunction stop(reason=\"Runtime stopped\",code=\"worker_stopped\",position=null){if(dead)return;dead=true;closeMovie();for(const url of movies.values())URL.revokeObjectURL(url);movies.clear();closeAudio();closeNative();fontBytes.clear();nativeImages.clear();nativeFonts.clear();if(runtimeConfig.pdf)pdfCloseAll();endTransferSlot();try{if(code)parent.postMessage({channel:'canary-runtime-diagnostic',code,...position},runtimeConfig.parent);}catch{}worker?.terminate();picker?.remove();pickerControls?.remove();releasePreviews();pathSizes.clear();for(const image of assetImages.values())image.src='';assetImages.clear();assetFonts.clear();assetFontStyle?.remove();jsonAssets.clear();binaryAssets.clear();binaryRequests.clear();for(const url of assetURLs.values())URL.revokeObjectURL(url);assetURLs.clear();for(const p of pending.values())clearTimeout(p.timer);pending.clear();view.replaceChildren();status.textContent='This app stopped. '+reason+'. Copy this message to your AI so it can fix the tool, then reload.';status.style.userSelect='text';status.style.webkitUserSelect='text';}\n// Only trusted renderer messages are displayed: arbitrary exception text can contain data.\nfunction diagnostic(error){\n const allowed=new Set(['Invalid tree','Too many nodes','Text too long','Invalid element','Invalid node shape','Unsupported element','Invalid attributes','Invalid children','Invalid attribute','Duplicate ID','Invalid dimensions','Graphics budget exceeded','Missing sprite','Invalid sprite bounds','Invalid canvas font','Invalid drawing','Invalid drawing command','Drawing stack limit exceeded','Unbalanced drawing stack','Clip requires save/restore','Unsupported drawing command','Invalid request','Invalid asset','Invalid audio','Invalid message data','Picker already open','Message limit','Unknown element','Unsupported property','Invalid canvas','Unsupported command']);\n return allowed.has(error?.message)?'Renderer rejected operation: '+error.message+(checkingCommand?' at draw command '+checkingCommand:''):'Runtime initialization or rendering failed';\n}\nfunction build(tree,depth=0,budget={n:0},ids=new Map(),svgParent=null){\n const inSvg=svgParent!==null;\n if(!Array.isArray(tree)||depth>24)throw Error('Invalid tree');const fragment=document.createDocumentFragment();\n for(const node of tree){if(++budget.n>2000)throw Error('Too many nodes');\n  if(typeof node==='string'){if(node.length>65536)throw Error('Text too long');if(inSvg){if(node.trim())throw Error('Unsupported element');continue;}fragment.append(document.createTextNode(node));continue;}\n  if(!keys(node,['tag','attrs','children']))throw Error('Invalid node shape');\n  const isSvgRoot=!inSvg&&node.tag==='svg';\n  if(inSvg){\n   if((svgParent!=='svg'&&svgParent!=='g')||!svgTags.has(node.tag))throw Error('Unsupported element');\n  }else if(!isSvgRoot&&!tags.has(node.tag))throw Error('Unsupported element');\n  const attributes=Object.hasOwn(node,'attrs')?node.attrs:{};\n  const children=Object.hasOwn(node,'children')?node.children:[];\n  if(!plain(attributes))throw Error('Invalid attributes');\n  if(!Array.isArray(children))throw Error('Invalid children');\n  if(isSvgRoot||inSvg){\n   const seen=new Set(),canonical=[];\n   for(const [rawKey,v] of Object.entries(attributes)){\n    const k=rawKey==='viewbox'?'viewBox':rawKey==='preserveaspectratio'?'preserveAspectRatio':rawKey;\n    if(seen.has(k))throw Error('Invalid attribute');seen.add(k);\n    if(!validSvgAttr(node.tag,k,v))throw Error('Invalid attribute');\n    if(k==='id'){if(ids.has(v))throw Error('Duplicate ID');}\n    canonical.push([k,v]);\n   }\n   if(isSvgRoot&&!seen.has('viewBox'))throw Error('Invalid attribute');\n   const el=document.createElementNS(SVG_NS,node.tag);\n   for(const [k,v] of canonical){if(k==='id')ids.set(v,el);el.setAttribute(k,v);}\n   el.append(build(children,depth+1,budget,ids,node.tag));fragment.append(el);continue;\n  }\n  if(node.tag==='canvas'){\n   const w=attributes.width===undefined?300:Number(attributes.width),h=attributes.height===undefined?150:Number(attributes.height);\n   if(!Number.isInteger(w)||!Number.isInteger(h)||w<0||h<0||w>2048||h>2048)throw Error('Invalid dimensions');\n   budget.pixels=(budget.pixels||0)+w*h;if(budget.pixels>MAX_PIXELS)throw Error('Graphics budget exceeded');\n  }\n  const el=document.createElement(node.tag);\n  for(const [k,v] of Object.entries(attributes)){\n   const type=k==='type'&&((node.tag==='input'&&'text number email tel search date time datetime-local month week checkbox radio range color password'.split(' ').includes(v))||(node.tag==='button'&&['button','submit','reset'].includes(v)));\n   if((!attrs.has(k)&&!type&&!(node.tag==='img'&&['asset','alt'].includes(k))&&!(node.tag==='optgroup'&&k==='label'))||!string(v))throw Error('Invalid attribute');\n   if(['data-file-drop','data-review-send','data-transfer-result'].includes(k)&&v!=='true')throw Error('Invalid attribute');\n   if(k==='open'&&!['','open','true'].includes(v))throw Error('Invalid attribute');\n   if(k==='id'){if(!/^[a-zA-Z][\\w-]{0,63}$/.test(v)||ids.has(v))throw Error('Duplicate ID');ids.set(v,el);}\n   if(['width','height'].includes(k)&&(!/^\\d{1,4}$/.test(v)||Number(v)>2048))throw Error('Invalid dimensions');\n   if(k==='asset')displayAsset(el,v);else el.setAttribute(k,v);\n  }\n  if(node.tag==='img'&&!Object.hasOwn(attributes,'asset'))throw Error('Invalid asset');\n  // Tool suggestions should not compete with browser autofill or keyboard corrections.\n  if(node.tag==='textarea'||(node.tag==='input'&&['text','search','email','tel'].includes(el.type))){\n   el.setAttribute('autocomplete','off');el.setAttribute('autocorrect','off');\n   el.setAttribute('autocapitalize','none');el.setAttribute('spellcheck','false');\n  }\n  el.append(build(children,depth+1,budget,ids));fragment.append(el);\n }return fragment;\n}\nfunction render(tree){if(runtimeConfig.pdf)pdfCloseAll();const ids=new Map(),fragment=build(tree,0,{n:0},ids);releasePreviews();closeNative();pathSizes.clear();view.replaceChildren(style,fragment);nodes.clear();for(const [id,el] of ids)nodes.set(id,el);}\nconst style=document.createElement('style');style.nonce=document.currentScript.nonce;style.textContent=':host{display:block}[hidden]{display:none!important}'+runtimeConfig.css;\n// A deliberately small subset of Canvas font syntax. Never resolve caller URLs,\n// local font names or fallback lists; uploaded faces were loaded before boot.\nfunction canvasFont(value){\n if(typeof value!=='string'||value.length>64)return null;\n const match=/^([1-9][0-9]{0,2})px ([A-Za-z][A-Za-z0-9_-]{0,47})$/.exec(value);\n if(!match||Number(match[1])>128)return null;\n const name=match[2];\n if(assetFonts.has(name))return match[1]+'px \"'+name+'\"';\n return name==='sans-serif'?match[1]+'px sans-serif':null;\n}\nlet checkingCommand=0;\nfunction draw(id,commands){\n const el=nodes.get(id);if(canvasModes.get(el)==='native'||el?.tagName!=='CANVAS'||!el.isConnected||!Array.isArray(commands)||commands.length>2500)throw Error('Invalid drawing');\n const arity={clearRect:4,fillRect:4,strokeRect:4,beginPath:0,closePath:0,moveTo:2,lineTo:2,stroke:0,fill:0,arc:5};\n const scoped=commands.some(c=>Array.isArray(c)&&['save','restore','clip','setTransform','globalAlpha'].includes(c[0]));\n let pixels=0,characters=0,calls=0,clips=0;\n let matrix=[1,0,0,1],stack=[];\n let size=scoped?0:(pathSizes.get(id)||0),total=Array.from(pathSizes.values()).reduce((a,b)=>a+b,0)-(pathSizes.get(id)||0);\n // Admit the complete batch before touching the canvas, including retained paths\n // from previous messages. A stroke/fill does not clear a Canvas current path.\n for(const command of commands){\n  checkingCommand++;\n  if(!Array.isArray(command))throw Error('Invalid drawing command');const [op,...a]=command;\n  if(op==='save'&&a.length===0){\n   if(stack.length>=16)throw Error('Drawing stack limit exceeded');stack.push(matrix);\n  }else if(op==='restore'&&a.length===0){\n   if(!stack.length)throw Error('Unbalanced drawing stack');matrix=stack.pop();\n  }else if(op==='setTransform'&&a.length===6&&a.every((n,i)=>Number.isFinite(n)&&Math.abs(n)<=(i<4?32:10000))){matrix=a.slice(0,4);\n  }else if(op==='globalAlpha'&&a.length===1&&Number.isFinite(a[0])&&a[0]>=0&&a[0]<=1){}\n  else if(op==='clip'&&a.length===0){\n   if(!stack.length)throw Error('Clip requires save/restore');\n   clips+=size;if(clips>MAX_PATH||total+clips+size>MAX_PATHS)throw Error('Graphics budget exceeded');\n  }else if(Object.hasOwn(arity,op)&&a.length===arity[op]&&a.every(n=>Number.isFinite(n)&&Math.abs(n)<=10000)){\n   if(op==='arc'&&a[2]<0)throw Error('Invalid drawing command');\n   if(op==='beginPath')size=0;\n   else if(['moveTo','lineTo','closePath','arc'].includes(op))size+=op==='arc'?8:1;\n   if(size>MAX_PATH||total+size+clips>MAX_PATHS)throw Error('Graphics budget exceeded');\n  }else if(op==='drawImage'){\n   const image=assetImages.get(a[0]);\n   if(!image)throw Error('Missing sprite');\n   if(![3,5,9].includes(a.length)||!a.slice(1).every(n=>Number.isFinite(n)&&Math.abs(n)<=10000))throw Error('Invalid drawing command');\n   const w=image.naturalWidth,h=image.naturalHeight;\n   const [sx,sy,sw,sh,dx,dy,dw,dh]=a.length===9?a.slice(1):[0,0,w,h,a[1],a[2],a.length===5?a[3]:w,a.length===5?a[4]:h];\n   if(sx<0||sy<0||sw<=0||sh<=0||sx+sw>w||sy+sh>h||dw<=0||dh<=0)throw Error('Invalid sprite bounds');\n   // Charge the transformed bounding box, never less than the original area.\n   const [a0,b,c,d]=matrix;\n   pixels+=Math.max(Math.ceil(dw)*Math.ceil(dh),Math.ceil(Math.abs(a0)*dw+Math.abs(c)*dh)*Math.ceil(Math.abs(b)*dw+Math.abs(d)*dh));if(pixels>MAX_DRAW_PIXELS)throw Error('Graphics budget exceeded');\n  }else if(op==='fillText'||op==='strokeText'){\n   if(![3,4].includes(a.length)||typeof a[0]!=='string'||a[0].length>256||!a.slice(1).every(n=>Number.isFinite(n)&&Math.abs(n)<=10000)||(a.length===4&&(a[3]<=0||a[3]>2048)))throw Error('Invalid drawing command');\n   characters+=a[0].length;calls++;\n   if(characters>MAX_TEXT_BATCH||calls>MAX_TEXT_CALLS_BATCH)throw Error('Graphics budget exceeded');\n  }else if(op==='font'){if(a.length!==1||!canvasFont(a[0]))throw Error('Invalid canvas font');}\n  else if(op==='textAlign'&&a.length===1&&['left','right','center','start','end'].includes(a[0])){}\n  else if(op==='textBaseline'&&a.length===1&&['top','hanging','middle','alphabetic','ideographic','bottom'].includes(a[0])){}\n  else if(op==='imageSmoothingEnabled'&&a.length===1&&typeof a[0]==='boolean'){}\n  else if(['fillStyle','strokeStyle'].includes(op)&&a.length===1&&typeof a[0]==='string'&&/^(#[0-9a-f]{3,8}|[a-z]{1,20})$/i.test(a[0])){}\n  else if(op==='lineWidth'&&a.length===1&&Number.isFinite(a[0])&&a[0]>0&&a[0]<=100){}\n  else throw Error('Unsupported drawing command');\n }\n checkingCommand=0;\n if(stack.length)throw Error('Unbalanced drawing stack');\n const now=performance.now();if(now-drawWindow>=1000){drawWindow=now;drawnPixels=0;}\n if(now-textWindow>=1000){textWindow=now;textUnits=0;textCalls=0;}\n if(drawnPixels+pixels>MAX_DRAW_PIXELS_SECOND||textUnits+characters>MAX_TEXT_SECOND||textCalls+calls>MAX_TEXT_CALLS_SECOND)throw Error('Graphics budget exceeded');\n drawnPixels+=pixels;textUnits+=characters;textCalls+=calls;\n canvasModes.set(el,'draw');\n const ctx=el.getContext('2d');\n let depth=0;\n // Legacy batches retain their documented styles/path. New state operations\n // opt into a balanced scope so clipping and transforms cannot leak.\n if(scoped)ctx.save();\n try{\n  if(scoped){ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.beginPath();}\n  for(const [op,...a] of commands){\n   if(op==='save'){ctx.save();depth++;}\n   else if(op==='restore'){ctx.restore();depth--;}\n   else if(op==='clip'||op==='setTransform')ctx[op](...a);\n   else if(op==='drawImage')ctx.drawImage(assetImages.get(a[0]),...a.slice(1));\n   else if(op==='fillText'||op==='strokeText')ctx[op](...a);\n   else if(op==='font')ctx.font=canvasFont(a[0]);\n   else if(Object.hasOwn(arity,op))ctx[op](...a);\n   else ctx[op]=a[0];\n  }\n }finally{\n  if(scoped){while(depth>0){ctx.restore();depth--;}ctx.restore();ctx.beginPath();pathSizes.delete(id);}\n }\n if(!scoped)pathSizes.set(id,size);\n}\n// Native canvases are opt-in per element, with eligibility supplied only by\n// the server. This is a resource handoff, never a forwarding/network operation.\nfunction nativeSize(el){\n const r=el.getBoundingClientRect(),dpr=Math.min(3,Math.max(1,devicePixelRatio||1));\n const cssWidth=Math.max(0,Math.min(10000,r.width)),cssHeight=Math.max(0,Math.min(10000,r.height));\n const rawW=cssWidth*dpr,rawH=cssHeight*dpr,maxDim=Math.max(rawW,rawH);\n const scale=maxDim>2048?2048/maxDim:1;\n return {cssWidth,cssHeight,dpr,pixelWidth:Math.max(1,Math.min(2048,Math.round(rawW*scale))),pixelHeight:Math.max(1,Math.min(2048,Math.round(rawH*scale)))};\n}\nfunction closeNative(){\n if(dead)cancelAssets();\n nativeObserver?.disconnect();nativeObserver=null;\n if(nativeResizeFrame)cancelAnimationFrame(nativeResizeFrame);nativeResizeFrame=0;\n for(const [id,s] of nativeCanvases)send({kind:'native_closed',id,generation:s.generation});\n nativeCanvases.clear();\n}\nfunction pruneNative(){\n for(const [id,s] of nativeCanvases)if(!s.el.isConnected||nodes.get(id)!==s.el){\n  nativeObserver?.unobserve(s.el);nativeCanvases.delete(id);send({kind:'native_closed',id,generation:s.generation});\n }\n}\nfunction queueNativeResize(){\n if(dead||nativeResizeFrame||!nativeCanvases.size)return;\n nativeResizeFrame=requestAnimationFrame(()=>{\n  nativeResizeFrame=0;pruneNative();\n  for(const [id,s] of nativeCanvases){\n   const size=nativeSize(s.el);\n   if(JSON.stringify(size)!==JSON.stringify(s.size)){s.size=size;send({kind:'native_resize',id,generation:s.generation,size});}\n  }\n });\n}\naddEventListener('resize',queueNativeResize);\nasync function nativeAction(m){\n const fail=error=>send({kind:'result',id:m.id,error});\n if(runtimeConfig.nativeCanvas!==true)return fail('Native canvas requires an account-owned app and enabled runtime');\n try{\n  if(m.action==='native_acquire'){\n   const el=nodes.get(m.payload.id);\n   if(el?.tagName!=='CANVAS'||!el.isConnected||canvasModes.has(el)||nativeCanvases.size>=2)return fail('Canvas is unavailable or already in use');\n   if(typeof el.transferControlToOffscreen!=='function'||typeof ResizeObserver!=='function')return fail('Native canvas is not supported by this browser');\n   const size=nativeSize(el),generation=++nativeSequence;\n   // Pixel admission is bounded on handoff. Native code can allocate additional\n   // GPU resources afterwards: browser limits, not a claimed hard GPU quota.\n   const canvas=el.transferControlToOffscreen();canvasModes.set(el,'native');\n   nativeCanvases.set(m.payload.id,{el,size,generation});\n   nativeObserver??=new ResizeObserver(queueNativeResize);nativeObserver.observe(el);\n   send({kind:'result',id:m.id,result:{canvas,size,generation}},[canvas]);\n  }else if(m.action==='native_image'){\n   const name=m.payload.name;\n   if(declared(name,'image/')&&!lazyLoaded.has(name))return afterAssets([name],()=>nativeAction(m));\n   const image=assetImages.get(name);\n   if(!image||nativeImages.has(name))return fail('Unknown or already delivered image asset');\n   nativeImages.add(name); // Reserve before await: hostile concurrent requests cannot duplicate it.\n   const bitmap=await createImageBitmap(image);\n   if(dead){bitmap.close();return;}\n   send({kind:'result',id:m.id,result:bitmap},[bitmap]);\n  }else{\n   const name=m.payload.name;\n   if(declared(name,'font/')&&!lazyLoaded.has(name))return afterAssets([name],()=>nativeAction(m));\n   const bytes=fontBytes.get(name);\n   if(!bytes||nativeFonts.has(name))return fail('Unknown or already delivered font asset');\n   nativeFonts.add(name);const buffer=bytes.slice().buffer;\n   send({kind:'result',id:m.id,result:buffer},[buffer]);\n  }\n }catch{fail('Native graphics unavailable');}\n}\n\n// Presentation only: reserve the clicked drop area's space for the parent-owned\n// encrypted link controls. No link, key or plaintext enters this renderer/worker.\nfunction endTransferSlot(){transferSlot?.close();transferSlot=null;}\nfunction beginTransferSlot(id){\n endTransferSlot();\n const target=pickerTarget;if(!target?.isConnected||target.getAttribute('data-file-drop')!=='true')return;\n const slots=view.querySelectorAll('[data-transfer-result=true]');\n const el=slots.length===1&&slots[0].id&&nodes.get(slots[0].id)===slots[0]?slots[0]:target;\n const original=el.style.cssText;let last='',observer;\n const bounds=()=>{const r=el.getBoundingClientRect();return {left:r.left,top:r.top,width:r.width,height:r.height};};\n const notify=()=>{if(dead)return;const b=bounds(),next=JSON.stringify(b);if(next===last)return;last=next;parent.postMessage({channel:'canary-transfer-layout',id,bounds:b},runtimeConfig.parent);};\n el.style.setProperty('visibility','hidden','important');\n el.style.setProperty('pointer-events','none','important');\n if(typeof ResizeObserver==='function'){observer=new ResizeObserver(notify);observer.observe(root);observer.observe(el);}\n const mutations=new MutationObserver(notify);mutations.observe(view,{childList:true,subtree:true,attributes:true});\n addEventListener('resize',notify);addEventListener('scroll',notify,true);\n transferSlot={id,bounds,resize(height){el.style.setProperty('min-height',height+'px','important');notify();},close(){observer?.disconnect();mutations.disconnect();removeEventListener('resize',notify);removeEventListener('scroll',notify,true);el.style.cssText=original;}};\n last=JSON.stringify(bounds());\n}\nfunction request(id,action,payload,preview,userActivated=false,complete){\n if(pending.size>=8||!Number.isSafeInteger(id)||!plain(payload))throw Error('Invalid request');\n const wire=++seq,timer=setTimeout(()=>{pending.delete(wire);if(transferSlot?.id===wire)endTransferSlot();const error='Request timed out; check saved data before retrying.';if(complete)complete({error});else send({kind:'result',id,error});},action.startsWith('state_')?30000:300000);\n pending.set(wire,{id,timer,preview,previewElement:preview?nodes.get(preview):null,complete});parent.postMessage({channel:'canary-interface',id:wire,action,payload,...(userActivated?{userActivated:true}:{}),...(action==='transfer_open'&&transferSlot?.id===wire?{transferBounds:transferSlot.bounds()}:{})},runtimeConfig.parent);\n}\nasync function uploadFiles(id,action,files,multiple){\n if(!files.length||files.length>(multiple?10:1)){send({kind:'result',id,error:multiple?'Choose up to 10 files at a time.':'Choose one file at a time.'});return;}\n if(action==='transfer_open'){\n  if(files[0].size<1||files[0].size>95000000){send({kind:'result',id,error:'Choose a file up to 95 MB.'});return;}\n  beginTransferSlot(seq+1);\n  try{request(id,action,{file:files[0]},undefined,true);}catch(error){endTransferSlot();throw error;}return;\n }\n if(!multiple){try{request(id,action,{file:files[0],name:files[0].name});}catch{send({kind:'result',id,error:'Please wait and try again.'});}return;}\n const results=[];\n try{for(const file of files){const reply=await new Promise(resolve=>request(id,action,{file,name:file.name},undefined,false,resolve));if(reply.error)throw Error(reply.error);results.push(reply.result);}send({kind:'result',id,result:results});}\n catch(error){send({kind:'result',id,error:String(error.message)});}\n}\n// Marked file targets open synchronously in the trusted click, before the worker\n// can start progress. Preserve the click contract, but deliver it only after a\n// selection. The worker gets no file bytes or filenames from this event.\nfunction chooseTargetFiles(el,notify){\n if(picker||dead)return;\n droppedFiles=null;pickerGesture=0;\n const input=document.createElement('input');input.type='file';input.multiple=true;input.hidden=true;\n picker=input;document.body.append(input);\n let finished=false;\n const close=()=>{if(finished)return false;finished=true;input.remove();if(picker===input)picker=null;return true;};\n input.oncancel=()=>close();\n input.onchange=()=>{\n  const files=Array.from(input.files);\n  if(!close()||dead||!files.length||!el.isConnected||nodes.get(el.id)!==el||el.disabled||el.closest('[hidden]'))return;\n  if(files.length>10){notify('Choose up to 10 files at a time.');return;}\n  droppedFiles=files;pickerTarget=el;pickerGesture=Date.now();\n  setTimeout(()=>{if(droppedFiles===files){droppedFiles=null;pickerGesture=0;}},1500);\n  notify();\n };\n try{input.click();}catch{close();}\n}\n// Files come only from native choice or a trusted user drop. Never expose bytes to tool code.\nfunction pick(id,action='file_upload',multiple=false){\n if(picker){send({kind:'result',id,error:'Picker already open'});return;}\n if(!pickerGesture||Date.now()-pickerGesture>1500){send({kind:'result',id,error:'Tap Choose a file to open the file picker.'});return;}\n pickerGesture=0;\n if(droppedFiles){const files=droppedFiles;droppedFiles=null;uploadFiles(id,action,files,multiple);return;}\n const input=document.createElement('input');input.type='file';input.multiple=multiple;input.hidden=true;\n picker=input;document.body.append(input);\n // WebKit can discard native activation across the worker round trip. Keep a\n // platform-owned inline fallback: its trusted click opens the same native\n // input synchronously, without granting file access to tool code.\n const controls=document.createElement('div'),choose=document.createElement('button'),cancel=document.createElement('button');\n pickerControls=controls;controls.id='runtime-file-choice';controls.setAttribute('role','group');controls.setAttribute('aria-label','File selection');\n choose.textContent='Choose a file';cancel.textContent='Cancel';choose.type=cancel.type='button';\n controls.append(choose,cancel);document.body.append(controls);\n let finished=false;\n const close=()=>{if(finished)return false;finished=true;input.remove();controls.remove();picker=null;pickerControls=null;return true;};\n const open=()=>{try{if(typeof input.showPicker==='function')input.showPicker();else input.click();}catch{choose.focus();}};\n // WebKit can expose showPicker without opening a picker in this iframe.\n // A fresh trusted click uses the established file-input activation path.\n choose.onclick=e=>{if(e.isTrusted&&!finished&&!dead){try{input.click();}catch{choose.focus();}}};\n cancel.onclick=e=>{if(e.isTrusted&&close())send({kind:'result',id,error:'Cancelled'});};\n input.oncancel=()=>{if(close())send({kind:'result',id,error:'Cancelled'});};\n input.onchange=()=>{const files=Array.from(input.files);if(!close())return;if(!files.length){send({kind:'result',id,error:'Cancelled'});return;}uploadFiles(id,action,files,multiple);};\n open();\n}\n\nfunction appPosition(line,column){\n if(!Number.isSafeInteger(runtimeConfig.workerPrefixLines)||column<1||column>2097153)return null;\n let local=line-runtimeConfig.workerPrefixLines;\n for(const [index,length] of (runtimeConfig.scriptLines||[]).entries()){\n  if(local<1)return null;\n  if(local<=length)return {script:index+1,line:local,column};\n  local-=length+1; // The semicolon between executable scripts has its own line.\n }\n return null;\n}\n\nfunction boot(){\ntry{\n if(dead)return;\n render(runtimeConfig.nodes);\n worker=new Worker('/worker.js'+location.search);\n worker.onerror=e=>{\n  const line=Number.isSafeInteger(e.lineno)&&e.lineno>0?e.lineno:0;\n  const column=Number.isSafeInteger(e.colno)&&e.colno>0?e.colno:0;\n  const position=appPosition(line,column);\n  const where=position?' in script '+position.script+', line '+position.line+', column '+column:line?' at generated worker line '+line+', column '+column:'';\n  stop('Worker JavaScript error'+where,'worker_error',position);\n };\n worker.onmessageerror=()=>stop('Invalid worker message','invalid_message_data');\n worker.onmessage=({data:m,ports=[]})=>{\n  for(const port of ports)port.close();\n  if(dead)return;if(Date.now()-start>=1000){start=Date.now();count=0;}if(++count>100)return stop('Message rate exceeded: maximum 100 messages per second','message_rate');\n  try{\n   if(ports.length||!plain(m))throw Error('Invalid message data');\n   messageData(m);\n   if(m.kind==='event_rejection'&&keys(m,['kind']))return stop('Event handler promise rejected','event_rejection');\n   if(m.kind==='worker_rejection'&&keys(m,['kind']))return stop('Worker JavaScript promise rejected','worker_rejection');\n   if(m.kind==='worker_error'&&keys(m,['kind']))return stop('Worker JavaScript promise rejected','worker_error');\n   if(runtimeConfig.lazy&&m.kind==='draw'&&shape(m,{kind:string,id:string,commands:Array.isArray}))return drawWithAssets(m.id,m.commands);\n   if(m.kind==='render'&&shape(m,{kind:string,tree:Array.isArray}))render(m.tree);\n   else if(m.kind==='set'&&shape(m,{kind:string,id:string,values:plain})){\n    const el=nodes.get(m.id);if(!el)throw Error('Unknown element');\n    for(const [k,v] of Object.entries(m.values)){\n     if(k==='asset'&&string(v))displayAsset(el,v);\n     else if(['text','value'].includes(k)&&string(v)){el[k==='text'?'textContent':'value']=v;prunePreviews();pruneNative();if(runtimeConfig.pdf)pdfPrune();}\n     else if(k==='hidden'&&typeof v==='boolean'&&el.namespaceURI===SVG_NS)el.toggleAttribute('hidden',v);\n     else if(['hidden','disabled','checked'].includes(k)&&typeof v==='boolean')el[k]=v;\n     else throw Error('Unsupported property');\n    }\n   }else if(m.kind==='draw'&&shape(m,{kind:string,id:string,commands:Array.isArray}))draw(m.id,m.commands);\n   else if(m.kind==='audio')audioCommand(m);\n   else if(m.kind==='data'&&shape(m,{kind:string,id:integer,action:string,payload:plain})){\n    if(m.id<=lastRequest||!payloadValid(m.action,m.payload))throw Error('Invalid request');\n    lastRequest=m.id;\n    if(['native_acquire','native_image','native_font'].includes(m.action))nativeAction(m);\n    else if(m.action==='video')videoAction(m);\n    else if(m.action==='asset_bytes')readBytes(m);\n    else if(m.action==='asset_json'){\n     if(!keys(m.payload,['name'])||typeof m.payload.name!=='string')throw Error('Invalid request');\n     readJSON(m);\n    }else if(['pdf_open','pdf_render','pdf_close'].includes(m.action)&&runtimeConfig.pdf)pdfAction(m);\n    else if(m.action==='file_preview'&&keys(m.payload,['id','target'])&&string(m.payload.id)&&string(m.payload.target)&&nodes.has(m.payload.target))request(m.id,'file_read',{id:m.payload.id},m.payload.target);\n    else if(m.action==='file_pick'&&keys(m.payload,['multiple'])&&(m.payload.multiple===undefined||typeof m.payload.multiple==='boolean'))pick(m.id,'file_upload',m.payload.multiple===true);\n    else if(m.action==='approval_pick')pick(m.id,'approval_upload');\n    else if(m.action==='approval_download'&&keys(m.payload,['id'])&&string(m.payload.id))request(m.id,m.action,m.payload);\n    else if(m.action==='canvas_upload'&&keys(m.payload,['id','name'])&&string(m.payload.id)&&string(m.payload.name)){\n     const canvas=nodes.get(m.payload.id);if(canvasModes.get(canvas)==='native'||canvas?.tagName!=='CANVAS')throw Error('Invalid canvas');\n     canvas.toBlob(blob=>{if(dead)return;try{if(!blob)throw Error();request(m.id,'file_upload',{file:blob,name:m.payload.name});}catch{send({kind:'result',id:m.id,error:'Could not upload drawing.'});}},'image/png');\n    }\n    else if(m.action==='file_download'&&keys(m.payload,['id'])&&string(m.payload.id))request(m.id,m.action,m.payload);\n    else if(m.action==='transfer_open')pick(m.id,'transfer_open');\n    else if(m.action==='user_sign_in'){if(!pickerGesture||Date.now()-pickerGesture>5000)send({kind:'result',id:m.id,error:'Click to sign in'});else{pickerGesture=0;request(m.id,m.action,{},undefined,true);}}\n    else if(m.action==='secure_messages_open'){if(!pickerGesture||Date.now()-pickerGesture>5000)send({kind:'result',id:m.id,error:'Click to open secure messages'});else{pickerGesture=0;request(m.id,m.action,{},undefined,true);}}\n    else if(m.action==='review_request'&&reviewGesture&&Date.now()-reviewGesture<30000){reviewGesture=0;request(m.id,m.action,m.payload,undefined,true);}\n    else if(actions.has(m.action))request(m.id,m.action,m.payload);\n    else send({kind:'result',id:m.id,error:'Unsupported capability'});\n   }else throw Error('Unsupported command');\n  }catch(error){stop(diagnostic(error),diagnostic(error).startsWith('Renderer rejected')?error.message.toLowerCase().replace(/[ /]/g,'_'):'worker_stopped');}\n };\n for(const event of ['click','input','change','submit','pointerdown','pointermove','pointerup','pointercancel','keydown','keyup'])view.addEventListener(event,e=>{\n  if(event==='submit')e.preventDefault();if(!e.isTrusted||dead)return;\n  if(event==='click'||event==='keydown'||event==='pointerup')unlockAudio();\n  const el=e.target.closest('[id]');if(!el||!nodes.has(el.id))return;\n  if(event==='pointerdown'&&el.tagName==='CANVAS')el.setPointerCapture(e.pointerId);\n  const rect=el.getBoundingClientRect();\n  const nativeSize=nativeCanvases.get(el.id)?.size;\n  const message={kind:'event',id:el.id,event,value:String(el.value||'').slice(0,4000),checked:!!el.checked,key:String(e.key||'').slice(0,32),x:((e.clientX-rect.left)*(el.tagName==='CANVAS'?(nativeSize?.pixelWidth??el.width)/rect.width:1))||0,y:((e.clientY-rect.top)*(el.tagName==='CANVAS'?(nativeSize?.pixelHeight??el.height)/rect.height:1))||0};\n  if(event.startsWith('pointer')){\n   message.pointerId=e.pointerId;\n   message.pointerType=['touch','mouse','pen'].includes(e.pointerType)?e.pointerType:'';\n   message.movementX=event==='pointermove'&&Number.isFinite(e.movementX)?e.movementX:0;\n   message.movementY=event==='pointermove'&&Number.isFinite(e.movementY)?e.movementY:0;\n  }\n  if(event==='keydown'||event==='keyup')message.code=String(e.code||'').slice(0,32);\n  if(event==='click'&&el.getAttribute('data-file-drop')==='true'){\n   e.preventDefault?.();if(el.disabled||el.closest('[hidden]'))return;\n   chooseTargetFiles(el,error=>send(error?{...message,error}:message));return;\n  }\n  if(event==='click'||(event==='keydown'&&['Enter',' '].includes(e.key))){droppedFiles=null;pickerTarget=el;pickerGesture=Date.now();if(el.getAttribute('data-review-send')==='true')reviewGesture=Date.now();}\n  send(message);\n });\n for(const event of ['dragover','dragleave','drop'])view.addEventListener(event,e=>{\n  if(!e.isTrusted||dead)return;\n  const el=e.target.closest('[data-file-drop=true]');\n  if(event!=='dragleave')e.preventDefault();\n  if(!el||!el.id||nodes.get(el.id)!==el||el.disabled||el.closest('[hidden]'))return;\n  if(event==='dragover'){if(e.dataTransfer)e.dataTransfer.dropEffect='copy';el.classList.add('canary-file-drag');return;}\n  el.classList.remove('canary-file-drag');if(event!=='drop')return;\n  droppedFiles=null;pickerGesture=0;\n  const files=e.dataTransfer?.files;\n  if(!files?.length)return;\n  if(files.length>10){send({kind:'event',id:el.id,event:'drop',error:'Choose up to 10 files at a time.'});return;}\n  droppedFiles=Array.from(files);pickerTarget=el;pickerGesture=Date.now();\n  const batch=droppedFiles;setTimeout(()=>{if(droppedFiles===batch)droppedFiles=null;},1500);\n  send({kind:'event',id:el.id,event:'drop'});\n });\n addEventListener('message',e=>{\n  if(dead||e.source!==parent||e.origin!==runtimeConfig.parent)return;\n  const m=e.data;\n  if(m?.channel==='canary-watch'&&typeof m.connected==='boolean'){send({kind:'watch',connected:m.connected,changed:m.changed===true});return;}\n  if(m?.channel==='canary-runtime-revoke'){stop('App access ended. Reload to reopen it',null);return;}\n  if(m?.channel==='canary-transfer-slot'&&transferSlot&&m.id===transferSlot.id){\n   if(m.release===true)endTransferSlot();\n   else if(Number.isFinite(m.height)&&m.height>=0&&m.height<=1000)transferSlot.resize(m.height);\n   return;\n  }\n  if(m?.channel!=='canary-interface-result')return;\n  if(m.error&&transferSlot?.id===m.id)endTransferSlot();\n  const p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);\n  if(p.complete){p.complete(m.error?{error:String(m.error)}:{result:m.result});return;}\n  if(p.preview&&!m.error){try{\n   const result=m.result;if(!['image/png','image/jpeg','image/webp'].includes(result?.content_type)||typeof result.content!=='string'||result.content.length>14000000)throw Error('Unsupported preview');\n   const el=nodes.get(p.preview);if(!el?.isConnected||el!==p.previewElement)throw Error('Preview target removed');\n   prunePreviews();const retained=Array.from(previews.entries()).reduce((n,[id,entry])=>n+(id===p.preview?0:entry.bytes),0);\n   if(retained+Math.floor(result.content.length*3/4)>MAX_PREVIEW_BYTES||(!previews.has(p.preview)&&previews.size>=16))throw Error('Preview budget exceeded');\n   const bytes=Uint8Array.from(atob(result.content),c=>c.charCodeAt(0));const blob=new Blob([bytes],{type:result.content_type}),url=URL.createObjectURL(blob);const image=document.createElement('img');image.alt='File preview';image.src=url;image.width=Math.min(640,root.clientWidth||640);\n   releasePreview(p.preview);previews.set(p.preview,{url,bytes:bytes.length,target:el,image});el.replaceChildren(image);send({kind:'result',id:p.id,result:{shown:true}});return;\n  }catch{send({kind:'result',id:p.id,error:'Preview unavailable; download the file.'});return;}}\n  send({kind:'result',id:p.id,...(m.error?{error:String(m.error)}:{result:m.result})});\n });\n\n // Data-free start signal, sent once to the configured parent only. Parents use it\n // to tell a renderer that never loaded (no signal) from a quiet app.\n if(!dead)try{parent.postMessage({channel:'canary-runtime-ready'},runtimeConfig.parent);}catch{}\n}catch(error){stop(diagnostic(error),diagnostic(error).startsWith('Renderer rejected')?error.message.toLowerCase().replace(/[ /]/g,'_'):'worker_stopped');}\n}\naddEventListener('pagehide',()=>stop('Page closed',null));\nfunction startDesignAssets(){\ntry{prepareAssets();if(assetURLs.size||assetFonts.size)decodeAssets().then(boot).catch(()=>stop('Invalid asset','invalid_asset'));else boot();}\ncatch(error){stop(diagnostic(error),'invalid_asset');}\n}\nif(runtimeConfig.lazy){\n try{startLazy();}catch{stop('Invalid asset','invalid_asset');}\n return;\n}\nif(!runtimeConfig.delivery){startDesignAssets();return;}\nconst nonce=runtimeConfig.delivery;\nfunction deliveryFailed(){\n if(dead)return;\n stop('Asset delivery failed',null);\n status.textContent='Could not load the app. Check your connection and reload.';\n}\nconst expiry=setTimeout(deliveryFailed,25000);\nasync function receiveDesign(e){\n if(dead||e.source!==parent||e.origin!==runtimeConfig.parent||e.data?.channel!=='canary-design'||e.data.nonce!==nonce)return;\n removeEventListener('message',receiveDesign);\n if(!e.data.assets){clearTimeout(expiry);deliveryFailed();return;}\n try{\n  const assets=Object.create(null),entries=Object.entries(runtimeConfig.expected);\n  if(entries.length>(runtimeConfig.assetCountLimit??64)||Object.keys(e.data.assets).length!==entries.length)throw Error();\n  let total=0;\n  for(const [key,expected] of entries){\n   const buffer=e.data.assets[key];\n   if(!(buffer instanceof ArrayBuffer)||buffer.byteLength!==expected.size||buffer.byteLength>1048576||(total+=buffer.byteLength)>2097152)throw Error();\n   const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',buffer));\n   if(Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('')!==expected.digest)throw Error();\n   assets[key]={type:expected.content_type,buffer};\n  }\n  if(dead)return;\n  runtimeConfig.assets=assets;\n  startDesignAssets();\n }catch{stop('Invalid asset','invalid_asset');}\n finally{clearTimeout(expiry);}\n}\naddEventListener('message',receiveDesign);\nparent.postMessage({channel:'canary-design-ready',nonce},runtimeConfig.parent);\n})();\n";
const SDK_JS = "// Convenience API only; enforcement is in the trusted renderer and server.\n(() => {\n  addEventListener('unhandledrejection',()=>postMessage({kind:'worker_rejection'}));\n  let sequence=0, handler=()=>{};\n  const pending=new Map(), watchers=new Set();\n  const binaryAssets=new Map(),nativeSurfaces=new Map(),nativeImages=new Map(),nativeFonts=new Map();\n  const resizeSurface=(surface,size)=>{\n    surface.size=size;\n    if(surface.canvas.width!==size.pixelWidth||surface.canvas.height!==size.pixelHeight){\n      surface.canvas.width=size.pixelWidth;surface.canvas.height=size.pixelHeight;\n      if(surface.type==='2d')surface.context.imageSmoothingEnabled=false;\n    }\n    surface.resize?.(size);\n  };\n  let pushConnected=false;\n  const runWatch=w=>{\n    if(w.stopped)return;\n    if(w.busy){w.dirty=true;return;}\n    const wait=1000-(Date.now()-w.last);\n    if(wait>0){clearTimeout(w.queued);w.queued=setTimeout(()=>runWatch(w),wait);return;}\n    w.busy=true;w.dirty=false;w.last=Date.now();\n    Promise.resolve().then(()=>{if(!w.stopped)return w.refresh();}).catch(()=>{}).finally(()=>{w.busy=false;if(w.dirty)runWatch(w);});\n  };\n\n  const call=(action,payload)=>new Promise((resolve,reject)=>{\n    const id=++sequence;\n    const timer=setTimeout(()=>{pending.delete(id);reject(Error('Request timed out; check saved data before retrying.'));},action.startsWith('state_')?31000:310000);\n    pending.set(id,{resolve,reject,timer});postMessage({kind:'data',id,action,payload});\n  });\n  addEventListener('message',({data:m})=>{\n    if(m?.kind==='native_resize'||m?.kind==='native_closed'){\n      const s=nativeSurfaces.get(m.id);\n      if(s&&s.generation===m.generation){\n        if(m.kind==='native_resize')resizeSurface(s,m.size);\n        else{s.closed=true;s.canvas.width=0;s.canvas.height=0;nativeSurfaces.delete(m.id);s.close?.();}\n      }\n    }\n    if(m?.kind==='watch'){pushConnected=m.connected===true;if(m.changed===true)for(const w of watchers)runWatch(w);}\n    if(m?.kind==='event'){\n      const result=handler(m);\n      if(result instanceof Promise)result.catch(()=>postMessage({kind:'event_rejection'}));\n    }\n    if(m?.kind==='result'){\n      const p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);\n      m.error?p.reject(Error(m.error)):p.resolve(m.result);\n    }\n  });\n  self.canary=Object.freeze({\n    users:Object.freeze({requestId:()=>call('user_request_id',{}),current:()=>call('user_context',{}),signIn:()=>call('user_sign_in',{}),view:(name,options={})=>call('user_view',{name,...options}),act:(action,input,requestId)=>call('user_action',{action,input,request_id:requestId}),receipt:id=>call('user_receipt',{id})}),\n    documents:Object.freeze({open:(target,id,access)=>call('pdf_open',{target,id,...(access?{access}:{})}),render:(handle,{page=1,scale=1,x=0,y=0}={})=>call('pdf_render',{handle,page,scale,x,y}),close:handle=>call('pdf_close',{handle})}),\n    video:Object.freeze({\n      play:(name,options={})=>call('video',{op:'play',name,options}),\n      pause:()=>call('video',{op:'pause'}),\n      stop:()=>call('video',{op:'stop'}),\n      frame:()=>call('video',{op:'frame'})\n    }),\n    audio:Object.freeze({\n      play:(name,options={})=>postMessage({kind:'audio',op:'play',name,options}),\n      set:(name,options)=>postMessage({kind:'audio',op:'set',name,options}),\n      stop:name=>postMessage({kind:'audio',op:'stop',...(name===undefined?{}:{name})}),\n      tone:options=>postMessage({kind:'audio',op:'tone',options})\n    }),\n    assets:Object.freeze({\n      bytes:name=>{\n        if(!binaryAssets.has(name)){\n          const pending=call('asset_bytes',{name}).catch(error=>{binaryAssets.delete(name);throw error;});\n          binaryAssets.set(name,pending);\n        }\n        return binaryAssets.get(name);\n      },\n      json:name=>call('asset_json',{name}),\n      image:name=>{if(!nativeImages.has(name))nativeImages.set(name,call('native_image',{name}));return nativeImages.get(name);},\n      font:name=>{\n        if(!nativeFonts.has(name))nativeFonts.set(name,call('native_font',{name}).then(async bytes=>{\n          const face=new FontFace(name,bytes);await face.load();self.fonts.add(face);return face;\n        }));\n        return nativeFonts.get(name);\n      }\n    }),\n    canvas:Object.freeze({acquire:async(id,type='2d')=>{\n      const result=await call('native_acquire',{id,type});\n      const canvas=result.canvas;\n      canvas.width=result.size.pixelWidth;canvas.height=result.size.pixelHeight;\n      const context=canvas.getContext(type);\n      if(!context)throw Error('Requested native context is not supported by this browser');\n      if(type==='2d')context.imageSmoothingEnabled=false;\n      const s={...result,canvas,context,type,closed:false};nativeSurfaces.set(id,s);\n      return Object.freeze({canvas,context,get size(){return s.size;},get closed(){return s.closed;},\n        onResize:fn=>{s.resize=fn;fn(s.size);},onClose:fn=>{s.close=fn;}\n      });\n    }}),\n    draw:(id,commands)=>postMessage({kind:'draw',id,commands}),\n    set:(id,values)=>postMessage({kind:'set',id,values}),\n    launch:()=>call('launch_context',{}),\n    complete:result=>call('complete',result),\n    transfers:Object.freeze({create:()=>call('transfer_open',{}),revoke:id=>call('link_revoke',{id})}),\n    messages:Object.freeze({open:()=>call('secure_messages_open',{})}),\n    links:Object.freeze({create:payload=>call('link_request',payload),list:()=>call('link_list',{}),revoke:id=>call('link_revoke',{id})}),\n    reviews:Object.freeze({request:payload=>call('review_request',payload),list:(options={})=>call('review_list',options)}),\n    sharing:Object.freeze({ready:ready=>call('share_ready',{ready})}),\n    files:Object.freeze({fromCanvas:(id,name='signature.png')=>call('canvas_upload',{id,name}),pick:(options={})=>call('file_pick',options),preview:(target,id)=>call('file_preview',{target,id}),download:id=>call('file_download',{id})}),\n    approvals:Object.freeze({pick:()=>call('approval_pick',{}),download:id=>call('approval_download',{id}),send:id=>call('approval_send',{id}),reviewLink:id=>call('approval_review_link',{id})}),\n    api:Object.freeze({call:(connection,operation,input={},options={})=>call('api_call',{connection,operation,input,...(options.requestId?{request_id:options.requestId}:{})}),download:(connection,operation,input={})=>call('api_download',{connection,operation,input})}),\n    state:Object.freeze({load:()=>call('state_load',{}),save:(data,revision)=>call('state_save',{data,revision})}),\n    export:()=>call('export',{}),\n    configure:()=>call('configure',{}),\n    ai:Object.freeze({generate:({instructions,input}={})=>call('ai_generate',{instructions,input})}),\n    mail:Object.freeze({list:(options={})=>call('mail_list',options),message:options=>call('mail_message',options),compose:()=>call('mail_compose',{}),send:fields=>call('mail_send',fields)}),\n    websiteAnalytics:Object.freeze({sites:()=>call('website_sites',{}),add:hostname=>call('website_add',{hostname}),remove:id=>call('website_remove',{id}),report:(id,days=7)=>call('website_report',{id,days})}),\n    appointments:Object.freeze({downloadCalendar:id=>call('calendar_export',{id})}),\n    watch:(refresh,{interval=5000}={})=>{\n      if(typeof refresh!=='function'||watchers.size>=8)throw Error('Watch limit');\n      const w={refresh,last:0,busy:false,stopped:false};watchers.add(w);\n      if(watchers.size===1)call('watch_control',{enabled:true}).catch(()=>{});\n      const delay=Number.isFinite(interval)?Math.max(5000,interval):5000;\n      const timer=setInterval(()=>{if(Date.now()-w.last>=(pushConnected?Math.max(30000,delay):delay))runWatch(w);},1000);\n      runWatch(w);\n      return ()=>{if(w.stopped)return;w.stopped=true;clearInterval(timer);clearTimeout(w.queued);watchers.delete(w);if(!watchers.size){pushConnected=false;call('watch_control',{enabled:false}).catch(()=>{});}};\n    },\n    render:tree=>postMessage({kind:'render',tree}),\n    on:fn=>{handler=fn;},\n    data:Object.freeze({\n      read:()=>call('read',{}),\n      write:payload=>call('write',payload),\n      list:(collection,options={})=>call('list',{collection,...options}),\n      get:(collection,id,options={})=>call('get',{...(options && typeof options==='object'?options:{}),collection,id}),\n      create:(collection,data)=>call('create',{collection,data}),\n      update:(collection,id,data,options={})=>call('update',{collection,id,data,...options}),\n      delete:(collection,id,options={})=>call('delete',{collection,id,...options})\n    })\n  });\n})();\n";
const LOCKDOWN_JS = "// Run before uploaded code, in a separate lexical scope. CSP remains the\n// independent backstop (including for import(), which is language syntax).\n// Remove direct network APIs as well: some browser versions have worker CSP\n// enforcement gaps, notably EventSource in Firefox (bug 2031064).\n(() => {\n  const root=this, O=({}).constructor;\n  const names=['fetch','XMLHttpRequest','EventSource','WebSocket','WebTransport',\n    'RTCPeerConnection','webkitRTCPeerConnection','Worker','SharedWorker','importScripts','WebAssembly'];\n  const nativeCanvas=/* NATIVE_CANVAS */false;\n  if(!nativeCanvas)names.push('OffscreenCanvas','createImageBitmap','FontFace');\n  else if(typeof root.FontFace==='function'){\n    // Worker FontFace URL loads can bypass CSP in browser implementations.\n    // Accept only branded binary buffers, before uploaded code can poison any\n    // helpers. Do not expose the original constructor through the prototype.\n    const NativeFontFace=root.FontFace, construct=Reflect.construct, apply=Reflect.apply;\n    const isView=ArrayBuffer.isView;\n    const byteLength=O.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength').get;\n    function BinaryFontFace(family,source,descriptors){\n      let binary=isView(source);\n      if(!binary)try{apply(byteLength,source,[]);binary=true;}catch{}\n      if(!binary)throw new TypeError('Fonts require binary data');\n      return construct(NativeFontFace,[family,source,descriptors]);\n    }\n    BinaryFontFace.prototype=NativeFontFace.prototype;\n    O.defineProperty(NativeFontFace.prototype,'constructor',{value:BinaryFontFace,writable:false,configurable:false});\n    for(let object=root;object;object=O.getPrototypeOf(object)){\n      if(O.prototype.hasOwnProperty.call(object,'FontFace'))O.defineProperty(object,'FontFace',{value:BinaryFontFace,writable:false,configurable:false});\n    }\n    O.defineProperty(root,'FontFace',{value:BinaryFontFace,writable:false,configurable:false});\n  }\n  if(nativeCanvas){\n    const apply=Reflect.apply, nativeString=String, test=RegExp.prototype.exec;\n    // A native 2D filter may otherwise name an external SVG document. Preserve\n    // local CSS filters, but reject URL syntax and CSS escape/comment forms.\n    const context=root.OffscreenCanvasRenderingContext2D?.prototype;\n    const filter=context&&O.getOwnPropertyDescriptor(context,'filter');\n    if(filter?.set){\n      const setter=filter.set;\n      O.defineProperty(context,'filter',{get:filter.get,set(value){\n        const text=nativeString(value);\n        if(apply(test,/[\\\\/:]/,[text])||apply(test,/url\\s*\\(/i,[text]))throw new TypeError('External canvas filters are unavailable');\n        apply(setter,this,[text]);\n      },enumerable:filter.enumerable,configurable:false});\n    }\n    // Design assets are decoded in the host. In the worker, native bitmap\n    // copies may use only existing bitmaps, local canvases or raw ImageData.\n    // Arbitrary Blob/SVG decoders introduce additional URL-bearing parsers.\n    if(typeof root.createImageBitmap==='function'){\n      const nativeBitmap=root.createImageBitmap,getters=[];\n      for(const name of ['ImageBitmap','OffscreenCanvas','ImageData']){\n        const getter=root[name]&&O.getOwnPropertyDescriptor(root[name].prototype,'width')?.get;\n        if(getter)getters.push(getter);\n      }\n      function localBitmap(...args){\n        let local=false;\n        for(let i=0;i<getters.length;i++)try{apply(getters[i],args[0],[]);local=true;break;}catch{}\n        if(!local)throw new TypeError('Bitmap sources must be approved images or local pixels');\n        return apply(nativeBitmap,root,args);\n      }\n      for(let object=root;object;object=O.getPrototypeOf(object)){\n        if(O.prototype.hasOwnProperty.call(object,'createImageBitmap'))O.defineProperty(object,'createImageBitmap',{value:localBitmap,writable:false,configurable:false});\n      }\n      O.defineProperty(root,'createImageBitmap',{value:localBitmap,writable:false,configurable:false});\n    }\n  }\n  // WebGPU is outside this capability, including on browsers which expose it on\n  // WorkerNavigator rather than the global. Deny prototype access as well.\n  if(root.navigator){\n    for(let object=root.navigator;object;object=O.getPrototypeOf(object)){\n      if(O.prototype.hasOwnProperty.call(object,'gpu'))O.defineProperty(object,'gpu',{value:undefined,writable:false,configurable:false});\n    }\n    O.defineProperty(root.navigator,'gpu',{value:undefined,writable:false,configurable:false});\n  }\n  for(const name of names){\n    for(let object=root;object;object=O.getPrototypeOf(object)){\n      if(O.prototype.hasOwnProperty.call(object,name)){\n        O.defineProperty(object,name,{value:undefined,writable:false,configurable:false});\n      }\n    }\n    O.defineProperty(root,name,{value:undefined,writable:false,configurable:false});\n  }\n})();\n";

const WORKER_PREFIX = LOCKDOWN_JS + '\n;\n' + SDK_JS + '\n;(async()=>{\n"use strict";\n';
const WORKER_PREFIX_LINES = WORKER_PREFIX.split('\n').length - 1;

const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_CSS_BYTES = 65536;
const MAX_ASSETS = 128;
const MAX_ASSET_BYTES = 1024 * 1024;
const MAX_TOTAL_ASSET_BYTES = 50 * 1024 * 1024;
const MAX_JSON_ASSET_BYTES = 262144;
const MAX_NODES = 2000;
const MAX_DEPTH = 24;
const MAX_ERRORS = 100;

const RESERVED_ASSET_NAMES = new Set(['canary', 'constructor', 'prototype', '__proto__']);
const VOID_TAGS = new Set(['br', 'hr', 'img', 'input']);
const BOOLEAN_ATTRS = new Set(['hidden', 'disabled', 'required', 'readonly', 'multiple', 'checked', 'selected', 'open']);
const INPUT_TYPES = new Set('text number email tel search date time datetime-local month week checkbox radio range color password'.split(' '));
const BUTTON_TYPES = new Set(['button', 'submit', 'reset']);
const STRICT_TRUE_ATTRS = new Set(['data-file-drop', 'data-review-send', 'data-transfer-result']);
const ALLOWED_MANIFEST_KEYS = new Set(['collections', 'assets', 'storage', 'capabilities', 'access', 'connections', 'completion', 'completion_files', 'background_color']);
const MEDIA_COND = '\\(\\s*(?:(?:min|max)-width\\s*:\\s*[0-9]{1,5}px|prefers-reduced-motion\\s*:\\s*(?:reduce|no-preference)|prefers-color-scheme\\s*:\\s*(?:dark|light)|hover\\s*:\\s*(?:hover|none)|pointer\\s*:\\s*(?:fine|coarse))\\s*\\)';
const CSS_FUNCTIONS = new Set('rgb rgba hsl hsla calc min max clamp translate translatex translatey translate3d translatez scale scalex scaley scale3d rotate rotatex rotatey rotatez skew skewx skewy perspective cubic-bezier steps linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient repeat minmax fit-content blur brightness contrast drop-shadow grayscale hue-rotate invert opacity saturate sepia color-mix nth-child nth-of-type nth-last-child nth-last-of-type not is where has'.split(' '));

const CLOUD_ONLY_ACTIONS = new Set([
  'ai_generate', 'api_call', 'api_download',
  'mail_list', 'mail_message', 'mail_compose', 'mail_send',
  'transfer_open', 'secure_messages_open',
  'file_upload', 'file_read', 'file_download',
  'approval_upload', 'approval_download', 'approval_send', 'approval_review_link',
  'link_request', 'link_list', 'link_revoke',
  'review_request', 'review_list',
  'website_sites', 'website_add', 'website_remove', 'website_report',
  'pdf_open', 'pdf_render', 'pdf_close', 'pdf_context',
  'calendar_export', 'export', 'configure', 'complete', 'share_ready', 'read', 'write'
]);

// Extract exact element and attribute allowlists from the embedded host.js so
// the local HTML compiler can never drift from the trusted renderer.
function extractHostSet(label) {
  const match = new RegExp(`const ${label}=new Set\\('([^']+)'\\.split\\(' '\\)\\)`).exec(HOST_JS);
  if (!match) throw new Error(`Could not extract ${label} allowlist from host.js`);
  return new Set(match[1].split(' '));
}

const HOST_TAGS = extractHostSet('tags');
const HOST_ATTRS = extractHostSet('attrs');
const SVG_TAGS = extractHostSet('svgTags');
const SVG_ROOT_ATTRS = extractHostSet('svgRootAttrs');
const SVG_COMMON_ATTRS = extractHostSet('svgCommonAttrs');
const SVG_COLORS = extractHostSet('svgColors');
const SVG_GEOM_ATTRS = {
  path: ['d'],
  circle: ['cx', 'cy', 'r'],
  ellipse: ['cx', 'cy', 'rx', 'ry'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
  line: ['x1', 'y1', 'x2', 'y2'],
  polyline: ['points'],
  polygon: ['points']
};
const SVG_NUM_RE = /^-?(?:\d+(?:\.\d{1,4})?|\.\d{1,4})$/;
const SVG_POS_RE = /^(?:\d+(?:\.\d{1,4})?|\.\d{1,4})$/;
const SVG_PAR_RE = /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:[ \t\r\n]+(?:meet|slice))?)$/;
const SVG_TRANSFORM_ARITY = { translate: [1, 2], scale: [1, 2], rotate: [1, 3], skewX: [1], skewY: [1], matrix: [6] };
const SVG_SEPARATOR = /[ \t\r\n]*,[ \t\r\n]*|[ \t\r\n]+/;
const SVG_LEADING_SEPARATOR = new RegExp('^(?:' + SVG_SEPARATOR.source + ')');
const SVG_PATH_ARGS = { M: 'nn', L: 'nn', H: 'n', V: 'n', C: 'nnnnnn', S: 'nnnn', Q: 'nnnn', T: 'nn', A: 'rrnffnn' };

function svgCoord(v) { return SVG_NUM_RE.test(v) && Math.abs(Number(v)) <= 10000; }
function svgSize(v) { return SVG_POS_RE.test(v) && Number(v) <= 2048; }
function svgPosSize(v) { return svgSize(v) && Number(v) > 0; }
function svgOpacity(v) { return SVG_POS_RE.test(v) && Number(v) <= 1; }
function svgList(v) { return v.trim().split(SVG_SEPARATOR); }

function svgTransform(v) {
  if (v.length > 256) return false;
  let rest = v.trim();
  for (let calls = 0; calls < 8; calls++) {
    const call = /^(translate|scale|rotate|skewX|skewY|matrix)\(([^()]*)\)/.exec(rest);
    if (!call) return false;
    const args = svgList(call[2]);
    if (!SVG_TRANSFORM_ARITY[call[1]].includes(args.length) || !args.every(svgCoord)) return false;
    rest = rest.slice(call[0].length);
    if (!rest) return true;
    const sep = SVG_LEADING_SEPARATOR.exec(rest);
    if (!sep) return false;
    rest = rest.slice(sep[0].length);
  }
  return false;
}

function svgPath(v) {
  let rest = v.trim();
  if (!/^[Mm]/.test(rest)) return false;
  let group;
  let prev;
  while (rest) {
    if (/^[a-zA-Z]/.test(rest)) {
      const cmd = rest[0].toUpperCase();
      rest = rest.slice(1).trimStart();
      prev = null;
      if (cmd === 'Z') { group = null; continue; }
      group = SVG_PATH_ARGS[cmd];
    }
    if (!group) return false;
    for (const kind of group) {
      if (prev) {
        const sep = SVG_LEADING_SEPARATOR.exec(rest);
        if (sep) rest = rest.slice(sep[0].length);
        else if (prev !== 'f' && !/^[+.-]/.test(rest)) return false;
      }
      const token = (kind === 'f' ? /^[01]/ : /^[+-]?(?:\d+(?:\.\d{1,4})?|\.\d{1,4})/).exec(rest);
      if (!token) return false;
      const value = token[0].replace(/^\+/, '');
      if (kind === 'r' ? !svgSize(value) : !svgCoord(value)) return false;
      rest = rest.slice(token[0].length);
      prev = kind;
    }
    if (/^[ \t\r\n]+[a-zA-Z]/.test(rest)) rest = rest.trimStart();
  }
  return true;
}

function svgColor(v) {
  if (SVG_COLORS.has(v.toLowerCase()) || /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(v)) return true;
  const match = /^(rgb|rgba|hsl|hsla)\(([0-9.,+\- \t\r\n%/]{1,80})\)$/i.exec(v);
  if (!match) return false;
  const body = match[2];
  const legacy = body.includes(',');
  let parts;
  if (legacy) {
    parts = body.split(',').map(x => x.trim());
  } else {
    const [channels, alpha, ...extra] = body.split('/');
    if (extra.length) return false;
    parts = channels.trim().split(/[ \t\r\n]+/);
    if (parts.length !== 3) return false;
    if (alpha !== undefined) parts.push(alpha.trim());
  }
  if (![3, 4].includes(parts.length) || !parts.every(x => /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)%?$/.test(x))) return false;
  const units = parts.slice(0, 3).map(x => x.endsWith('%'));
  if (/^hsl/i.test(match[1])) return !units[0] && units[1] && units[2];
  return !legacy || units.every(x => x === units[0]);
}

function validSvgAttr(tag, k, v) {
  if (typeof v !== 'string' || Buffer.byteLength(v, 'utf8') > 4000) return false;
  if (k !== 'class' && k !== 'aria-label' && /[^\x20-\x7e\t\r\n]/.test(v)) return false;
  const ok = tag === 'svg'
    ? SVG_ROOT_ATTRS.has(k)
    : (SVG_COMMON_ATTRS.has(k) || (SVG_GEOM_ATTRS[tag] || []).includes(k));
  if (!ok) return false;
  if (tag === 'svg' && k === 'viewBox') {
    const a = svgList(v);
    return a.length === 4 && svgCoord(a[0]) && svgCoord(a[1]) && svgPosSize(a[2]) && svgPosSize(a[3]);
  }
  if (tag === 'svg' && (k === 'width' || k === 'height')) return /^\d{1,4}$/.test(v) && Number(v) <= 2048;
  if (tag === 'svg' && k === 'role') return ['img', 'presentation', 'none'].includes(v);
  if (tag === 'svg' && k === 'focusable') return ['true', 'false'].includes(v);
  if (tag === 'svg' && k === 'preserveAspectRatio') return SVG_PAR_RE.test(v);
  if (k === 'id') return /^[a-zA-Z][\w-]{0,63}$/.test(v);
  if (k === 'class' || k === 'aria-label') return true;
  if (k === 'aria-hidden') return ['true', 'false'].includes(v);
  if (k === 'fill' || k === 'stroke') return svgColor(v);
  if (['stroke-width', 'r', 'rx', 'ry', 'width', 'height'].includes(k)) return svgSize(v);
  if (['cx', 'cy', 'x', 'y', 'x1', 'y1', 'x2', 'y2'].includes(k)) return svgCoord(v);
  if (['opacity', 'fill-opacity', 'stroke-opacity'].includes(k)) return svgOpacity(v);
  if (k === 'stroke-linecap') return ['butt', 'round', 'square'].includes(v);
  if (k === 'stroke-linejoin') return ['miter', 'round', 'bevel'].includes(v);
  if (k === 'fill-rule' || k === 'clip-rule') return ['nonzero', 'evenodd'].includes(v);
  if (k === 'stroke-dasharray') {
    if (v === 'none') return true;
    const parts = svgList(v);
    return parts.length > 0 && parts.length <= 16 && parts.every(svgSize);
  }
  if (k === 'transform') return svgTransform(v);
  if (tag === 'path' && k === 'd') return svgPath(v);
  if ((tag === 'polyline' || tag === 'polygon') && k === 'points') {
    const parts = svgList(v);
    if (parts.length < (tag === 'polygon' ? 6 : 4) || parts.length % 2 !== 0) return false;
    return parts.every(x => (x.startsWith('+') ? SVG_POS_RE.test(x.slice(1)) && svgCoord(x.slice(1)) : svgCoord(x)));
  }
  return false;
}

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function cloneJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(item => canonicalJson(item)).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos|nbsp);/g, (whole, entity) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    if (entity === 'nbsp') return '\u00a0';
    const code = entity.startsWith('#x')
      ? Number.parseInt(entity.slice(2), 16)
      : Number.parseInt(entity.slice(1), 10);
    if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return whole;
    return String.fromCodePoint(code);
  });
}

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function validateCss(css) {
  const trimmed = css.trimEnd();
  check(Buffer.byteLength(trimmed, 'utf8') <= MAX_CSS_BYTES, 'CSS exceeds 64 KiB limit');
  const clean = css
    .replace(new RegExp('@media\\s*' + MEDIA_COND + '(?:\\s+and\\s+' + MEDIA_COND + ')*\\s*\\{', 'gi'), '{')
    .replace(/@keyframes\s+[a-zA-Z][a-zA-Z0-9_-]{0,63}\s*\{/gi, '{')
    .replace(/(?<=[{;\s])content\s*:\s*(?:""|'')/gi, 'content:none');
  check(/^[a-zA-Z0-9\s#.,:%;{}()\[\]=+*>~_-]*$/.test(clean), 'CSS contains unsupported syntax or characters');
  check(!/--|\b(?:url|image-set|src|expression|var|attr|paint|element)\s*\(/i.test(clean), 'CSS contains forbidden function or custom property');
  for (const match of clean.matchAll(/([a-zA-Z-]+)\s*\(/g)) {
    check(CSS_FUNCTIONS.has(match[1].toLowerCase()), `Unsupported CSS function: ${match[1]}()`);
  }
}

function validateManifest(manifest) {
  check(manifest && typeof manifest === 'object' && !Array.isArray(manifest), 'Manifest must be a JSON object');
  for (const key of Object.keys(manifest)) {
    check(ALLOWED_MANIFEST_KEYS.has(key), `Unsupported manifest key: ${key}`);
  }
  if (manifest.background_color !== undefined) {
    check(
      typeof manifest.background_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(manifest.background_color),
      'manifest.background_color must be a 6-digit hex color like #000000'
    );
  }
  const collections = manifest.collections || {};
  const access = manifest.access;
  check(collections && typeof collections === 'object' && !Array.isArray(collections), 'manifest.collections must be an object');
  check(Object.keys(collections).length <= 20, 'Maximum 20 collections allowed');
  check(!access || Object.keys(access).length === Object.keys(collections).length, 'manifest.access must match manifest.collections');

  for (const [name, schema] of Object.entries(collections)) {
    check(/^[a-z][a-z0-9_]{0,47}$/.test(name), `Invalid collection name: ${name}`);
    check(schema && schema.type === 'object' && schema.additionalProperties === false, `Invalid schema for collection ${name}`);
    check(schema.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties), `Missing properties for collection ${name}`);
    const fields = Object.keys(schema.properties);
    check(fields.length > 0 && fields.length <= 50, `Collection ${name} must have 1-50 fields`);
    check((schema.required || []).every(f => fields.includes(f)), `Collection ${name} has unknown required field`);
    if (access) {
      const policy = access[name];
      const agentWrite = policy?.agent_write || [];
      check(
        policy &&
          typeof policy.create === 'boolean' &&
          [policy.read, policy.write, agentWrite].every(
            list => Array.isArray(list) && list.length === new Set(list).size && list.every(f => fields.includes(f))
          ) &&
          (!agentWrite.length || (policy.sharing === 'local' && agentWrite.every(f => policy.write.includes(f)))),
        `Invalid access policy for collection ${name}`
      );
    }
  }

  if (manifest.storage !== undefined) {
    check(manifest.storage && typeof manifest.storage === 'object' && !Array.isArray(manifest.storage), 'manifest.storage must be an object');
    for (const [name, mode] of Object.entries(manifest.storage)) {
      check(Object.hasOwn(collections, name), `Unknown collection "${name}" in manifest.storage`);
      check(mode === 'standard' || mode === 'encrypted', `Invalid storage mode "${mode}" for collection "${name}"`);
    }
  }
}

function extractBackground(css) {
  const match = /(?:^|[}\s,])body\s*\{[^}]*?\bbackground(?:-color)?\s*:\s*(#[0-9a-fA-F]{3,8})\b/i.exec(css);
  return match ? match[1] : '#ffffff';
}

function parseAttributes(rawAttrs, tag, ids) {
  const attrs = {};
  const re = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = re.exec(rawAttrs))) {
    const name = match[1].toLowerCase();
    const hasValue = match[2] !== undefined || match[3] !== undefined || match[4] !== undefined;
    const rawValue = match[2] ?? match[3] ?? match[4] ?? '';
    const value = decodeEntities(rawValue);

    const isType =
      name === 'type' &&
      ((tag === 'input' && INPUT_TYPES.has(value)) || (tag === 'button' && BUTTON_TYPES.has(value)));
    const isImgAttr = tag === 'img' && (name === 'asset' || name === 'alt');
    const isOptgroupLabel = tag === 'optgroup' && name === 'label';
    check(HOST_ATTRS.has(name) || isType || isImgAttr || isOptgroupLabel, `Unsupported attribute "${name}" on <${tag}>`);
    if (STRICT_TRUE_ATTRS.has(name)) check(value === 'true', `Attribute "${name}" must equal "true"`);
    if (name === 'open') check(value === '' || value === 'open' || value === 'true', `Invalid open attribute value "${value}"`);
    if (name === 'id') {
      check(/^[a-zA-Z][\w-]{0,63}$/.test(value), `Invalid element id "${value}"`);
      check(!ids.has(value), `Duplicate element id "${value}"`);
      ids.add(value);
    }
    if (name === 'width' || name === 'height') {
      check(/^\d{1,4}$/.test(value) && Number(value) <= 2048, `Invalid ${name}="${value}" on <${tag}>`);
    }
    attrs[name] = BOOLEAN_ATTRS.has(name) && !hasValue ? '' : value;
  }
  if (tag === 'img') check(Object.hasOwn(attrs, 'asset'), '<img> requires an asset attribute');
  return attrs;
}

function parseSvgAttributes(rawAttrs, tag, ids) {
  const attrs = {};
  const re = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = re.exec(rawAttrs))) {
    let name = match[1].toLowerCase();
    if (name === 'viewbox') name = 'viewBox';
    else if (name === 'preserveaspectratio') name = 'preserveAspectRatio';
    const hasValue = match[2] !== undefined || match[3] !== undefined || match[4] !== undefined;
    check(hasValue, `Attribute "${name}" on <${tag}> requires a value`);
    const rawValue = match[2] ?? match[3] ?? match[4] ?? '';
    const value = decodeEntities(rawValue);
    check(!Object.hasOwn(attrs, name), `Duplicate attribute "${name}" on <${tag}>`);
    check(Buffer.byteLength(value, 'utf8') <= 4000, `Attribute "${name}" on <${tag}> exceeds 4000 byte limit`);
    check(validSvgAttr(tag, name, value), `Unsupported or invalid SVG attribute "${name}" on <${tag}>`);
    if (name === 'id') {
      check(!ids.has(value), `Duplicate element id "${value}"`);
      ids.add(value);
    }
    attrs[name] = value;
  }
  if (tag === 'svg') check(Object.hasOwn(attrs, 'viewBox'), '<svg> requires a viewBox attribute');
  return attrs;
}

function parseBodyNodes(markup) {
  const root = { tag: '__root__', children: [] };
  const stack = [root];
  const svgStack = [null];
  const ids = new Set();
  const count = { nodes: 0, pixels: 0 };
  const tokenRe = /<!--[\s\S]*?-->|<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>|<([a-zA-Z][a-zA-Z0-9-]*)(\s+(?:"[^"]*"|'[^']*'|[^'">])*?)?\s*(\/?)>|([^<]+)/g;

  let match;
  while ((match = tokenRe.exec(markup))) {
    if (match[0].startsWith('<!--')) continue;
    const svgParent = svgStack.at(-1);

    if (match[5] !== undefined) {
      const text = decodeEntities(match[5]);
      if (svgParent !== null) {
        if (text.trim().length === 0) continue;
        throw new Error('Text nodes are not supported inside <svg>');
      }
      if (text.length > 0) {
        check(text.length <= 65536, 'Text node exceeds 65536 character limit');
        check(++count.nodes <= MAX_NODES, 'Document exceeds 2000-node budget');
        stack.at(-1).children.push(text);
      }
      continue;
    }

    if (match[1] !== undefined) {
      const closeTag = match[1].toLowerCase();
      if (svgParent === null && VOID_TAGS.has(closeTag)) continue;
      check(stack.length > 1 && stack.at(-1).tag === closeTag, `Unexpected closing tag </${closeTag}>`);
      stack.pop();
      svgStack.pop();
      continue;
    }

    const tag = match[2].toLowerCase();
    const rawAttrs = match[3] || '';
    const selfClosing = match[4] === '/';

    if (svgParent === null && tag === 'svg') {
      check(stack.length - 1 <= MAX_DEPTH, 'Document exceeds maximum nesting depth of 24');
      check(++count.nodes <= MAX_NODES, 'Document exceeds 2000-node budget');
      const attrs = parseSvgAttributes(rawAttrs, 'svg', ids);
      const node = { tag: 'svg', attrs, children: [] };
      stack.at(-1).children.push(node);
      if (!selfClosing) {
        stack.push(node);
        svgStack.push('svg');
      }
      continue;
    }

    if (svgParent !== null) {
      check(
        (svgParent === 'svg' || svgParent === 'g') && SVG_TAGS.has(tag),
        `Unsupported SVG element <${tag}> inside <${svgParent}>`
      );
      check(stack.length - 1 <= MAX_DEPTH, 'Document exceeds maximum nesting depth of 24');
      check(++count.nodes <= MAX_NODES, 'Document exceeds 2000-node budget');
      const attrs = parseSvgAttributes(rawAttrs, tag, ids);
      const node = { tag, attrs, children: [] };
      stack.at(-1).children.push(node);
      if (!selfClosing) {
        stack.push(node);
        svgStack.push(tag);
      }
      continue;
    }

    check(HOST_TAGS.has(tag), `Unsupported HTML element <${tag}>`);
    check(stack.length - 1 <= MAX_DEPTH, 'Document exceeds maximum nesting depth of 24');
    check(++count.nodes <= MAX_NODES, 'Document exceeds 2000-node budget');

    const attrs = parseAttributes(rawAttrs, tag, ids);
    if (tag === 'canvas') {
      const w = attrs.width === undefined ? 300 : Number(attrs.width);
      const h = attrs.height === undefined ? 150 : Number(attrs.height);
      check(Number.isInteger(w) && Number.isInteger(h) && w >= 0 && h >= 0 && w <= 2048 && h <= 2048, 'Invalid canvas dimensions');
      count.pixels += w * h;
      check(count.pixels <= 8388608, 'Canvas pixel budget exceeded (max 8388608 total pixels)');
    }

    const node = { tag, attrs, children: [] };
    stack.at(-1).children.push(node);
    if (!VOID_TAGS.has(tag) && !selfClosing) {
      stack.push(node);
      svgStack.push(null);
    }
  }

  check(stack.length === 1, `Unclosed HTML element <${stack.at(-1).tag}>`);
  return root.children;
}

function compileHtml(input, fileName = 'app.html') {
  if (typeof input === 'object' && input !== null && Array.isArray(input.nodes)) {
    const manifest = input.manifest || {};
    validateManifest(manifest);
    const css = typeof input.css === 'string' ? input.css : '';
    if (css) validateCss(css);
    const javascript = typeof input.source === 'string' ? input.source : (typeof input.javascript === 'string' ? input.javascript : '');
    const scriptLines = Array.isArray(input.script_lines)
      ? input.script_lines
      : [javascript.split(/\r\n|[\r\n\u2028\u2029]/).length];
    const safeBg = typeof input.background === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(input.background)
      ? input.background
      : null;
    return {
      title: input.title || path.basename(fileName),
      manifest,
      nodes: input.nodes,
      css,
      javascript,
      scriptLines,
      background: safeBg || (manifest.background_color ? manifest.background_color.toLowerCase() : extractBackground(css))
    };
  }

  check(typeof input === 'string', 'App source must be a UTF-8 HTML string or compiled JSON object');
  check(Buffer.byteLength(input, 'utf8') <= MAX_HTML_BYTES, 'HTML exceeds 2 MiB account app limit');

  const withoutComments = input.replace(/<!--[\s\S]*?-->/g, '');
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(withoutComments);
  const title = titleMatch ? decodeEntities(titleMatch[1]).trim() || 'App' : path.basename(fileName, path.extname(fileName));

  let manifest = null;
  let css = '';
  const scripts = [];

  let svgDepth = 0;
  const stripped = withoutComments.replace(
    /<(script|style)\b((?:\s+(?:"[^"]*"|'[^']*'|[^'">])*?)?)\s*>([\s\S]*?)<\/\1\s*>|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+(?:"[^"]*"|'[^']*'|[^'">])*?)?)\s*(\/?)>/gi,
    (full, rawTag, rawAttrs, body, isClose, elemName, _elemAttrs, selfClose) => {
      if (!rawTag) {
        if (elemName.toLowerCase() === 'svg') {
          if (isClose) {
            if (svgDepth > 0) svgDepth -= 1;
          } else if (!selfClose) {
            svgDepth += 1;
          }
        }
        return full;
      }
      const tag = rawTag.toLowerCase();
      check(svgDepth === 0, `Unsupported SVG element <${tag}> inside <svg>`);
      if (tag === 'style') {
        check(!rawAttrs.trim(), '<style> tag must not have attributes');
        css += (css ? '\n' : '') + body;
      } else if (/\bid\s*=\s*(?:"supercanary-manifest"|'supercanary-manifest'|supercanary-manifest(?=\s|$))/i.test(rawAttrs)) {
        check(!manifest, 'Duplicate supercanary-manifest script block');
        manifest = JSON.parse(body);
      } else {
        check(/^\s*(?:type\s*=\s*(?:"text\/javascript"|'text\/javascript'|text\/javascript))?\s*$/i.test(rawAttrs), `Unsupported <script> attributes: ${rawAttrs.trim()}`);
        scripts.push(body);
      }
      return '';
    }
  );

  if (css) validateCss(css);
  manifest = manifest || {};
  validateManifest(manifest);

  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(stripped);
  let bodyMarkup;
  if (bodyMatch) {
    bodyMarkup = bodyMatch[1];
  } else {
    bodyMarkup = stripped
      .replace(/<!doctype\b[^>]*>/gi, '')
      .replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, '')
      .replace(/<\/?(?:html|body)\b[^>]*>/gi, '');
  }

  const nodes = parseBodyNodes(bodyMarkup);
  const javascript = scripts.join('\n;\n');
  const scriptLines = scripts.map(s => s.split(/\r\n|[\r\n\u2028\u2029]/).length);

  return {
    title,
    manifest,
    nodes,
    css,
    javascript,
    scriptLines,
    background: manifest.background_color ? manifest.background_color.toLowerCase() : extractBackground(css)
  };
}

const EXT_TO_TYPE = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.json': 'application/json',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

function verifyMagicBytes(type, buf) {
  if (buf.length === 0) return false;
  switch (type) {
    case 'image/png':
      return buf.length >= 8 &&
        buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
        buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
    case 'image/jpeg':
      return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case 'image/webp':
      return buf.length >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP';
    case 'audio/mpeg':
      return (buf.length >= 3 && buf.subarray(0, 3).toString('ascii') === 'ID3') ||
        (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
    case 'font/ttf':
      return buf.length >= 4 &&
        ((buf[0] === 0x00 && buf[1] === 0x01 && buf[2] === 0x00 && buf[3] === 0x00) ||
          buf.subarray(0, 4).toString('ascii') === 'true');
    case 'font/otf':
      return buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'OTTO';
    case 'font/woff':
      return buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'wOFF';
    case 'font/woff2':
      return buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'wOF2';
    case 'application/json': {
      if (buf.length > MAX_JSON_ASSET_BYTES) return false;
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
        const parsed = JSON.parse(text);
        return parsed !== null && typeof parsed === 'object';
      } catch {
        return false;
      }
    }
    default:
      return false;
  }
}

function loadAssets(assetsDir, manifestAssets = {}) {
  const assets = new Map();
  const expected = {};
  const warnings = [];
  let totalBytes = 0;

  if (assetsDir && fs.existsSync(assetsDir)) {
    const stat = fs.statSync(assetsDir);
    if (!stat.isDirectory()) {
      throw new Error(`Assets path is not a directory: ${assetsDir}`);
    }
    const entries = fs.readdirSync(assetsDir, { withFileTypes: true })
      .filter(e => e.isFile() && !e.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const ext = path.extname(entry.name).toLowerCase();
      const contentType = EXT_TO_TYPE[ext];
      if (!contentType) {
        warnings.push(`Ignored unsupported asset file: ${entry.name}`);
        continue;
      }
      const name = entry.name.slice(0, entry.name.length - ext.length);
      if (!/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(name) || RESERVED_ASSET_NAMES.has(name.toLowerCase())) {
        throw new Error(`Invalid asset name "${name}" from file ${entry.name}`);
      }
      if (assets.has(name)) {
        throw new Error(`Duplicate asset name "${name}" in ${assetsDir}`);
      }
      if (assets.size >= MAX_ASSETS) {
        throw new Error(`Asset count limit exceeded (max ${MAX_ASSETS})`);
      }
      const filePath = path.join(assetsDir, entry.name);
      const buffer = fs.readFileSync(filePath);
      if (buffer.length < 1 || buffer.length > MAX_ASSET_BYTES) {
        throw new Error(`Asset ${entry.name} must be between 1 byte and 1 MiB`);
      }
      if (contentType === 'application/json' && buffer.length > MAX_JSON_ASSET_BYTES) {
        throw new Error(`JSON asset ${entry.name} exceeds 256 KiB limit`);
      }
      if (!verifyMagicBytes(contentType, buffer)) {
        throw new Error(`Asset ${entry.name} failed ${contentType} header validation`);
      }
      totalBytes += buffer.length;
      if (totalBytes > MAX_TOTAL_ASSET_BYTES) {
        throw new Error('Total asset size exceeds 50 MiB limit');
      }
      const digest = sha256Hex(buffer);
      assets.set(name, { name, fileName: entry.name, contentType, size: buffer.length, digest, buffer });
      expected[name] = { content_type: contentType, digest, size: buffer.length };
    }
  }

  if (manifestAssets && typeof manifestAssets === 'object') {
    for (const name of Object.keys(manifestAssets)) {
      if (!assets.has(name)) {
        warnings.push(`Manifest declares asset "${name}", but no matching file was found in ${assetsDir || './assets'}`);
      }
    }
  }

  return { assets, expected, warnings };
}

function buildPlayers(usersConfig) {
  if (!usersConfig || typeof usersConfig !== 'object') return [];
  const players = [{ key: 'owner', label: 'Owner', role: null, user: null }];
  const roleNames = ['user'];
  if (usersConfig.roles && typeof usersConfig.roles === 'object') {
    for (const name of Object.keys(usersConfig.roles)) {
      if (name !== 'user' && !roleNames.includes(name)) roleNames.push(name);
    }
  }
  roleNames.forEach((role, idx) => {
    const id = `local-player-${idx + 1}`;
    const label = role === 'user' ? 'Player 1 (user)' : `Player ${idx + 1} (${role})`;
    players.push({
      key: `player${idx + 1}`,
      label,
      role,
      user: { id, name: role === 'user' ? 'Player 1' : `Player ${idx + 1}`, role }
    });
  });
  if (roleNames.length === 1) {
    players.push({
      key: 'player2',
      label: 'Player 2 (user)',
      role: 'user',
      user: { id: 'local-player-2', name: 'Player 2', role: 'user' }
    });
  }
  return players;
}

function validateRecord(schema, data) {
  check(data && typeof data === 'object' && !Array.isArray(data), 'Record must be an object');
  for (const key of schema.required || []) {
    check(Object.hasOwn(data, key), `Missing required field "${key}"`);
  }
  for (const [key, value] of Object.entries(data)) {
    check(Object.hasOwn(schema.properties, key), `Unknown field "${key}"`);
    const field = schema.properties[key];
    const typeOk = field.type === 'integer'
      ? Number.isSafeInteger(value)
      : field.type === 'number'
        ? Number.isFinite(value)
        : typeof value === field.type;
    check(typeOk, `Invalid type for field "${key}"`);
    if (field.minimum !== undefined && value < field.minimum) throw new Error(`Field "${key}" below minimum`);
    if (field.maximum !== undefined && value > field.maximum) throw new Error(`Field "${key}" above maximum`);
    if (field.minLength !== undefined && typeof value === 'string' && value.length < field.minLength) {
      throw new Error(`Field "${key}" shorter than minLength`);
    }
    if (field.maxLength !== undefined && typeof value === 'string' && value.length > field.maxLength) {
      throw new Error(`Field "${key}" longer than maxLength`);
    }
    if (field.enum && !field.enum.includes(value)) {
      throw new Error(`Field "${key}" must be one of: ${field.enum.join(', ')}`);
    }
  }
}

function createStore({ dataPath = null, ephemeral = false, getManifest, usersConfig = null, players = [] }) {
  const empty = () => ({
    state: { data: {}, revision: 0 },
    records: {},
    joined: {},
    receipts: {},
    sequence: 0
  });
  const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const storeKeys = new Set(['state', 'records', 'joined', 'receipts', 'sequence']);

  let db = empty();
  if (!ephemeral && dataPath) {
    let raw = null;
    try {
      raw = fs.readFileSync(dataPath, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        raw = null;
      } else {
        throw new Error(`Failed to read data file "${dataPath}": ${err.message || err}`);
      }
    }

    if (raw !== null) {
      let loaded;
      try {
        loaded = JSON.parse(raw);
      } catch (err) {
        throw new Error(`Refusing to overwrite malformed data file "${dataPath}": ${err.message}`);
      }

      const validShape =
        isPlainObject(loaded) &&
        Object.keys(loaded).length === storeKeys.size &&
        Object.keys(loaded).every(k => storeKeys.has(k)) &&
        isPlainObject(loaded.state) &&
        isPlainObject(loaded.state.data) &&
        Number.isSafeInteger(loaded.state.revision) &&
        loaded.state.revision >= 0 &&
        isPlainObject(loaded.records) &&
        Object.values(loaded.records).every(Array.isArray) &&
        isPlainObject(loaded.joined) &&
        isPlainObject(loaded.receipts) &&
        Number.isSafeInteger(loaded.sequence) &&
        loaded.sequence >= 0;

      if (!validShape) {
        throw new Error(
          `Refusing to overwrite unrecognized data file "${dataPath}": expected a Supercanary local runner store.`
        );
      }

      db = loaded;
    }
  }

  function persist() {
    if (ephemeral || !dataPath) return;
    const tmp = dataPath + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, dataPath);
  }

  function nextId(prefix = 'local') {
    const keys = new Set(Object.values(db.records).flat().map(r => r.id));
    let id;
    do {
      id = `${prefix}-${++db.sequence}`;
    } while (keys.has(id));
    return id;
  }

  function pick(row, fields) {
    const data = {};
    for (const field of fields) {
      if (Object.hasOwn(row.data, field)) data[field] = row.data[field];
    }
    return cloneJson({ id: row.id, revision: row.revision, data });
  }

  function assertUnencrypted(collection) {
    const storage = getManifest().storage || {};
    check(
      storage[collection] !== 'encrypted',
      `Collection "${collection}" uses encrypted storage, which requires hosted Supercanary and is unavailable in the local runner.`
    );
  }

  function rows(collection) {
    assertUnencrypted(collection);
    const collections = getManifest().collections || {};
    check(Object.hasOwn(collections, collection), `Unknown collection "${collection}"`);
    if (!Array.isArray(db.records[collection])) db.records[collection] = [];
    return db.records[collection];
  }

  function saveRow(collection, existing, values) {
    const collections = getManifest().collections || {};
    const merged = { ...(existing ? existing.data : {}), ...values };
    validateRecord(collections[collection], merged);
    let row = existing;
    if (!row) {
      row = { id: nextId('local'), revision: 0, data: {} };
      rows(collection).push(row);
    }
    row.data = merged;
    row.revision += 1;
    return row;
  }

  function effectiveContract(role) {
    const base = usersConfig?.contract;
    if (!base) return null;
    const spec = role && usersConfig.roles?.[role];
    if (!spec) return base;
    const views = {};
    for (const name of spec.views || []) {
      if (Object.hasOwn(base.views || {}, name)) views[name] = base.views[name];
    }
    const actions = {};
    for (const name of spec.actions || []) {
      if (Object.hasOwn(base.actions || {}, name)) actions[name] = base.actions[name];
    }
    return {
      collections: base.collections || {},
      views,
      actions
    };
  }

  function userScope(collection, user, contract) {
    assertUnencrypted(collection);
    const c = contract?.collections?.[collection];
    const p = (getManifest().access || {})[collection];
    check(
      c && p?.sharing === 'local' &&
        c.read.every(f => p.read.includes(f)) &&
        c.write.every(f => p.write.includes(f)),
      `Invalid player scope for collection "${collection}"`
    );
    const rawWhere = c.where || {};
    const scoped = Object.values(rawWhere).some(v => v && v.participant === true);
    check(c.public_read ? !scoped && !c.write.length && !c.create : scoped, 'Missing participant filter');
    const where = Object.fromEntries(
      Object.entries(rawWhere).map(([k, v]) => [k, v && v.participant === true ? user.id : v])
    );
    return {
      ...c,
      rawWhere,
      where,
      match: row => Object.entries(where).every(([k, v]) => row.data[k] === v)
    };
  }

  function executeUserAction(actionName, input, user, contract) {
    const action = contract?.actions?.[actionName];
    check(action && Object.hasOwn(contract.actions, actionName), `Action "${actionName}" denied`);
    validateRecord(action.input, input || {});
    const refs = new Map();

    function evalExpr(expr) {
      if (!expr || typeof expr !== 'object') return expr;
      if (Object.hasOwn(expr, 'input')) return input[expr.input];
      if (expr.field || expr.meta) {
        const [ref, key] = expr.field || expr.meta;
        const entry = refs.get(ref);
        check(entry, `Unknown step reference "${ref}"`);
        if (expr.meta && (key === 'id' || key === 'revision')) return entry.row[key];
        check(expr.field && userScope(entry.collection, user, contract).read.includes(key), `Field "${key}" denied`);
        return entry.row.data[key];
      }
      for (const op of ['add', 'subtract', 'multiply']) {
        if (expr[op]) {
          const [a, b] = expr[op].map(evalExpr);
          if (op === 'add') return a + b;
          if (op === 'subtract') return a - b;
          return a * b;
        }
      }
      throw new Error('Unsupported contract expression');
    }

    for (const step of action.steps || []) {
      if (step.op === 'assert') {
        const a = evalExpr(step.left);
        const b = evalExpr(step.right);
        const passed = {
          eq: a === b,
          neq: a !== b,
          gt: a > b,
          gte: a >= b,
          lt: a < b,
          lte: a <= b
        }[step.test];
        check(passed === true, 'Action assertion failed');
        continue;
      }
      const prior = refs.get(step.record);
      const collection = prior ? prior.collection : step.collection;
      const scope = userScope(collection, user, contract);
      check(!scope.public_read, 'Public views are read-only');
      let row;
      if (step.op === 'get') {
        const targetId = evalExpr(step.id);
        row = rows(collection).find(r => r.id === targetId && scope.match(r));
      } else {
        const creating = step.op === 'create';
        const accessPolicy = (getManifest().access || {})[collection];
        check(creating ? scope.create && accessPolicy?.create : step.op === 'update' && prior, 'Mutation denied');
        const set = {};
        for (const [k, expr] of Object.entries(step.set || {})) {
          check(scope.write.includes(k) && !Object.hasOwn(scope.where, k), `Write denied for "${k}"`);
          set[k] = evalExpr(expr);
        }
        row = saveRow(collection, prior ? prior.row : null, creating ? { ...set, ...scope.where } : set);
      }
      check(row && scope.match(row), 'Record outside player scope');
      refs.set(step.as, { row, collection });
    }
  }

  function ensureJoined(user) {
    if (!user || !usersConfig || db.joined[user.id]) return false;
    const snapshot = cloneJson(db);
    try {
      if (usersConfig.on_join?.action) {
        executeUserAction(usersConfig.on_join.action, usersConfig.on_join.input || {}, user, usersConfig.contract);
      }
      db.joined[user.id] = true;
      persist();
      return true;
    } catch (err) {
      db = snapshot;
      throw err;
    }
  }

  function reset() {
    db = empty();
    persist();
  }

  function dispatch(action, payload = {}, activeUser = null) {
    let mutated = false;

    if (action === 'launch_context') {
      return { result: { mode: activeUser ? 'player' : 'owner', local: true }, mutated };
    }

    if (CLOUD_ONLY_ACTIONS.has(action)) {
      throw new Error('This capability requires hosted Supercanary and is unavailable in the local runner.');
    }

    if (action === 'state_load') {
      check(!activeUser, 'canary.state is unavailable in player view');
      return { result: cloneJson(db.state), mutated };
    }

    if (action === 'state_save') {
      check(!activeUser, 'canary.state is unavailable in player view');
      check(payload && typeof payload.data === 'object' && !Array.isArray(payload.data), 'Invalid state data');
      check(Number.isSafeInteger(payload.revision) && payload.revision === db.state.revision, 'Revision conflict');
      db.state = { data: cloneJson(payload.data), revision: db.state.revision + 1 };
      persist();
      return { result: cloneJson(db.state), mutated: true };
    }

    if (['list', 'get', 'create', 'update', 'delete'].includes(action)) {
      check(!activeUser, 'canary.data denied in /play');
      const manifest = getManifest();
      const collection = payload.collection;
      assertUnencrypted(collection);
      const list = rows(collection);
      const policy = (manifest.access || {})[collection];
      check(policy, `Missing access policy for collection "${collection}"`);

      if (action === 'list') {
        const limit = payload.limit === undefined ? 100 : payload.limit;
        check(Number.isSafeInteger(limit) && limit >= 1 && limit <= 100, 'Invalid list limit');
        let start = 0;
        if (typeof payload.after === 'string' && payload.after.length > 0) {
          const idx = list.findIndex(r => r.id === payload.after);
          start = idx >= 0 ? idx + 1 : list.length;
        }
        const slice = list.slice(start, start + limit);
        const next = start + limit < list.length && slice.length > 0 ? slice.at(-1).id : null;
        return { result: { records: slice.map(r => pick(r, policy.read)), next }, mutated };
      }

      if (action === 'create') {
        check(policy.create === true, 'Create denied');
        const values = payload.data || {};
        check(Object.keys(values).every(f => policy.write.includes(f)), 'Write denied');
        const row = saveRow(collection, null, values);
        persist();
        return { result: pick(row, policy.read), mutated: true };
      }

      const row = list.find(r => r.id === payload.id);
      check(row, 'Missing record');

      if (action === 'get') {
        return { result: pick(row, policy.read), mutated };
      }

      check(Number.isSafeInteger(payload.revision) && payload.revision === row.revision, 'Revision conflict');

      if (action === 'delete') {
        check(policy.delete === true, 'Delete denied');
        list.splice(list.indexOf(row), 1);
        persist();
        return { result: { deleted: true }, mutated: true };
      }

      const values = payload.data || {};
      check(Object.keys(values).every(f => policy.write.includes(f)), 'Write denied');
      const saved = saveRow(collection, row, values);
      persist();
      return { result: pick(saved, policy.read), mutated: true };
    }

    if (action === 'user_context') {
      if (!activeUser || !usersConfig) return { result: null, mutated };
      mutated = ensureJoined(activeUser);
      return { result: { user: cloneJson(activeUser), app_id: 'local' }, mutated };
    }

    if (action === 'user_request_id') {
      check(activeUser && usersConfig, 'Sign in required');
      return { result: `request-${crypto.randomUUID()}`, mutated };
    }

    if (action === 'user_view') {
      check(activeUser && usersConfig, 'View denied');
      mutated = ensureJoined(activeUser) || mutated;
      const contract = effectiveContract(activeUser.role);
      const view = contract?.views?.[payload.name];
      check(view, `View "${payload.name}" denied`);
      const scope = userScope(view.collection, activeUser, contract);
      check(
        Array.isArray(view.fields) && view.fields.length > 0 && view.fields.every(f => scope.read.includes(f)),
        'View field denied'
      );
      let matched;
      let project;
      if (view.public_read === true) {
        check(!scope.public_read, 'Shared view cannot target a public_read collection');
        const participantFields = Object.entries(scope.rawWhere)
          .filter(([, v]) => v && v.participant === true)
          .map(([k]) => k);
        check(participantFields.length === 1, 'Shared view requires exactly one participant filter');
        const identityField = participantFields[0];
        const schemaProps = (getManifest().collections || {})[view.collection]?.properties || {};
        for (const field of view.fields) {
          check(!Object.hasOwn(scope.rawWhere, field), `Shared view cannot expose selector field "${field}"`);
          check(
            ['string', 'number', 'integer', 'boolean'].includes(schemaProps[field]?.type),
            `Shared view field "${field}" must be a scalar type`
          );
        }
        const fixedWhere = Object.entries(scope.rawWhere)
          .filter(([, v]) => !(v && v.participant === true));
        const knownPlayerIds = new Set((players || []).filter(p => p.user).map(p => p.user.id));
        matched = rows(view.collection).filter(row =>
          typeof row.data[identityField] === 'string' &&
          knownPlayerIds.has(row.data[identityField]) &&
          fixedWhere.every(([k, v]) => row.data[k] === v)
        );
        project = row => {
          const data = {};
          for (const field of view.fields) {
            if (!Object.hasOwn(row.data, field)) continue;
            const val = row.data[field];
            if (val === null || ['string', 'number', 'boolean'].includes(typeof val)) {
              data[field] = val;
            }
          }
          const revision = Number.parseInt(sha256Hex(canonicalJson(data)).slice(0, 13), 16) + 1;
          return cloneJson({ id: row.id, revision, data });
        };
      } else {
        matched = rows(view.collection).filter(scope.match);
        project = row => pick(row, view.fields);
      }
      let start = 0;
      if (typeof payload.after === 'string' && payload.after.length > 0) {
        const idx = matched.findIndex(r => r.id === payload.after);
        start = idx >= 0 ? idx + 1 : matched.length;
      }
      const limit = view.limit || 100;
      const slice = matched.slice(start, start + limit);
      const next = start + limit < matched.length && slice.length > 0 ? slice.at(-1).id : null;
      return { result: { records: slice.map(project), next }, mutated };
    }

    if (action === 'user_action') {
      check(activeUser && usersConfig, 'Action denied');
      mutated = ensureJoined(activeUser) || mutated;
      const reqId = payload.request_id;
      check(typeof reqId === 'string' && reqId.length > 0, 'Missing request_id');
      check(payload.action !== usersConfig.on_join?.action, 'Cannot invoke on_join action directly');
      const actionInput = payload.input || {};
      const digest = sha256Hex(canonicalJson({ action: payload.action, input: actionInput }));
      const receiptKey = `${activeUser.id}:${reqId}`;
      const existing = db.receipts[receiptKey];
      if (existing) {
        check(existing.action === payload.action && existing.digest === digest, 'request_conflict');
        return { result: { id: existing.id, status: existing.status }, mutated };
      }
      const snapshot = cloneJson(db);
      try {
        executeUserAction(payload.action, actionInput, activeUser, effectiveContract(activeUser.role));
        db.receipts[receiptKey] = { id: reqId, status: 'succeeded', action: payload.action, digest };
        persist();
        mutated = true;
      } catch (err) {
        db = snapshot;
        throw err;
      }
      return { result: { id: reqId, status: 'succeeded' }, mutated };
    }

    if (action === 'user_receipt') {
      check(activeUser && usersConfig, 'Missing receipt');
      const receiptKey = `${activeUser.id}:${payload.id}`;
      const receipt = db.receipts[receiptKey];
      check(receipt, 'Missing receipt');
      return { result: { id: receipt.id, status: receipt.status }, mutated };
    }

    throw new Error(`Unsupported local action: ${action}`);
  }

  return { dispatch, reset };
}

function readJsonBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff'
  });
  res.end(body);
}

function renderParentShell({ title, runtimeOrigin, players, activeKey, frameless, compileError, warnings, watch, background }) {
  const stageBg = typeof background === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(background)
    ? background
    : '#fff';
  const config = JSON.stringify({
    runtimeOrigin,
    activeKey,
    watch: Boolean(watch),
    frameless: Boolean(frameless)
  }).replace(/</g, '\\u003c');

  const selector = players.length > 0
    ? `<label class="sc-dev-select">View <select id="sc-dev-player">${players.map(p =>
        `<option value="${escapeHtml(p.key)}"${p.key === activeKey ? ' selected' : ''}>${escapeHtml(p.label)}</option>`
      ).join('')}</select></label>`
    : '';

  const toolbar = frameless ? '' : `
    <header class="sc-dev-bar" role="region" aria-label="Local runner controls">
      <div class="sc-dev-title"><strong>${escapeHtml(title)}</strong><span class="sc-dev-pill">localhost</span></div>
      <div class="sc-dev-actions">
        ${selector}
        <button type="button" id="sc-dev-errors" class="sc-dev-btn" aria-expanded="false" aria-controls="sc-dev-drawer">Errors <span id="sc-dev-error-count">0</span></button>
        <button type="button" id="sc-dev-reload" class="sc-dev-btn">Reload</button>
        <button type="button" id="sc-dev-reset" class="sc-dev-btn">Reset data</button>
      </div>
    </header>
    <aside id="sc-dev-drawer" class="sc-dev-drawer" hidden>
      <div class="sc-dev-drawer-head"><strong>Runtime &amp; compile diagnostics</strong><div><button type="button" id="sc-dev-clear" class="sc-dev-btn">Clear</button> <button type="button" id="sc-dev-close" class="sc-dev-btn">Close</button></div></div>
      <pre id="sc-dev-error-log"></pre>
    </aside>`;

  const body = compileError
    ? `<main class="sc-dev-compile-error"><h1>Could not compile app</h1><p>Fix the error below and save; this page reloads automatically.</p><pre>${escapeHtml(compileError)}</pre>${warnings.length ? `<h2>Warnings</h2><ul>${warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul>` : ''}</main>`
    : `<main class="sc-dev-stage"><iframe id="sc-dev-frame" title="${escapeHtml(title)}" sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer" src="${escapeHtml(runtimeOrigin + '/?launch=local')}"></iframe><p id="sc-dev-status" class="sc-dev-status" role="status"></p></main>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} · Local SuperCanary</title>
<style>
*{box-sizing:border-box}
html,body{margin:0;height:100%;font:15px/1.4 system-ui,-apple-system,sans-serif;color:#000;background:#fff}
body{display:flex;flex-direction:column;height:100dvh;overflow:hidden}
[hidden]{display:none!important}
.sc-dev-bar{flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 14px;border-bottom:1px solid #e2e2de;background:#fff;flex-wrap:wrap}
.sc-dev-title{display:flex;align-items:center;gap:8px;min-width:0}
.sc-dev-pill{font-size:12px;font-weight:600;padding:2px 8px;border-radius:999px;background:#ffde3b;color:#000}
.sc-dev-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sc-dev-btn,.sc-dev-select select{font:inherit;font-size:13px;padding:6px 10px;border:1.5px solid #000;border-radius:10px;background:#fff;color:#000;cursor:pointer;min-height:34px}
.sc-dev-btn:hover{background:#ffde3b}
.sc-dev-btn[data-has-errors="true"]{background:#f5645e;border-color:#f5645e;color:#fff}
.sc-dev-select{display:inline-flex;align-items:center;gap:6px;font-size:13px}
.sc-dev-stage{position:relative;flex:1;min-height:0;background:${stageBg}}
.sc-dev-stage iframe{display:block;width:100%;height:100%;border:0;background:${stageBg}}
.sc-dev-status{position:absolute;inset:12px auto auto 12px;margin:0;padding:6px 10px;border-radius:8px;background:#fff4d9;color:#000;font-size:13px}
.sc-dev-status:empty{display:none}
.sc-dev-drawer{position:fixed;right:12px;bottom:12px;z-index:10;width:min(560px,calc(100% - 24px));max-height:50vh;display:flex;flex-direction:column;border:1.5px solid #000;border-radius:12px;background:#fff;box-shadow:0 12px 32px rgba(0,0,0,.18);overflow:hidden}
.sc-dev-drawer-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-bottom:1px solid #e2e2de}
.sc-dev-drawer pre{margin:0;padding:12px;overflow:auto;font:12px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;word-break:break-word}
.sc-dev-compile-error{padding:28px;max-width:720px;margin:0 auto;overflow:auto}
.sc-dev-compile-error pre{padding:14px;background:#fff4d9;border:1.5px solid #000;border-radius:10px;white-space:pre-wrap;overflow-wrap:anywhere}
</style>
</head>
<body>
${toolbar}
${body}
<script>
(()=>{
  'use strict';
  const cfg=${config};
  const frame=document.getElementById('sc-dev-frame');
  const status=document.getElementById('sc-dev-status');
  const errBtn=document.getElementById('sc-dev-errors');
  const errCount=document.getElementById('sc-dev-error-count');
  const drawer=document.getElementById('sc-dev-drawer');
  const errLog=document.getElementById('sc-dev-error-log');
  let watchSource=null;

  async function refreshErrors(){
    if(!errBtn)return;
    try{
      const res=await fetch('/errors',{cache:'no-store'});
      if(!res.ok)return;
      const data=await res.json();
      const total=(data.compile_error?1:0)+(data.runtime_errors?.length||0)+(data.warnings?.length||0);
      errCount.textContent=String(total);
      errBtn.dataset.hasErrors=String((data.compile_error?1:0)+(data.runtime_errors?.length||0)>0);
      const lines=[];
      if(data.compile_error)lines.push('COMPILE ERROR:\\n'+data.compile_error);
      for(const w of data.warnings||[])lines.push('WARNING: '+w);
      for(const e of data.runtime_errors||[]){
        const loc=e.script?'script '+e.script+', line '+e.line+(e.column?', col '+e.column:''):'';
        lines.push('['+e.timestamp+'] '+(e.code||'error')+(loc?' ('+loc+')':'')+(e.message?': '+e.message:''));
      }
      errLog.textContent=lines.length?lines.join('\\n\\n'):'No errors recorded.';
    }catch{}
  }

  function stopWatch(){
    if(watchSource){watchSource.close();watchSource=null;}
    if(frame?.contentWindow)frame.contentWindow.postMessage({channel:'canary-watch',connected:false,changed:false},cfg.runtimeOrigin);
  }
  function startWatch(){
    if(watchSource)return;
    watchSource=new EventSource('/watch');
    watchSource.addEventListener('ready',()=>{
      if(frame?.contentWindow)frame.contentWindow.postMessage({channel:'canary-watch',connected:true,changed:false},cfg.runtimeOrigin);
    });
    watchSource.addEventListener('changed',()=>{
      if(frame?.contentWindow)frame.contentWindow.postMessage({channel:'canary-watch',connected:true,changed:true},cfg.runtimeOrigin);
    });
    watchSource.onerror=()=>{
      if(frame?.contentWindow)frame.contentWindow.postMessage({channel:'canary-watch',connected:false,changed:false},cfg.runtimeOrigin);
    };
  }

  async function bridge(action,payload){
    const res=await fetch('/bridge',{
      method:'POST',
      headers:{'content-type':'application/json'},
      body:JSON.stringify({as:cfg.activeKey,action,payload})
    });
    const data=await res.json();
    if(!res.ok)throw new Error(data.error||'Local bridge request failed');
    return data;
  }

  if(frame){
    addEventListener('message',async e=>{
      if(e.source!==frame.contentWindow||e.origin!==cfg.runtimeOrigin)return;
      const m=e.data;
      if(!m||typeof m!=='object')return;

      if(m.channel==='canary-runtime-ready'){
        if(status)status.textContent='';
        refreshErrors();
        return;
      }

      if(m.channel==='canary-runtime-diagnostic'){
        try{
          await bridge('runtime_error',{code:m.code||null,script:m.script||null,line:m.line||null,column:m.column||null});
        }catch{}
        refreshErrors();
        return;
      }

      if(m.channel==='canary-asset-request'){
        try{
          const res=await fetch('/assets/'+encodeURIComponent(m.name),{cache:'no-store'});
          if(!res.ok)throw new Error('Asset missing');
          const buffer=await res.arrayBuffer();
          frame.contentWindow.postMessage({channel:'canary-asset',nonce:m.nonce,name:m.name,buffer},cfg.runtimeOrigin,[buffer]);
        }catch{
          frame.contentWindow.postMessage({channel:'canary-asset',nonce:m.nonce,name:m.name},cfg.runtimeOrigin);
        }
        return;
      }

      if(m.channel==='canary-interface'){
        if(m.action==='watch_control'){
          if(m.payload?.enabled)startWatch();else stopWatch();
          frame.contentWindow.postMessage({channel:'canary-interface-result',id:m.id,result:{ok:true}},cfg.runtimeOrigin);
          return;
        }
        try{
          const result=await bridge(m.action,m.payload||{});
          frame.contentWindow.postMessage({channel:'canary-interface-result',id:m.id,result},cfg.runtimeOrigin);
        }catch(err){
          refreshErrors();
          frame.contentWindow.postMessage({channel:'canary-interface-result',id:m.id,error:String(err.message||err)},cfg.runtimeOrigin);
        }
      }
    });
  }

  document.getElementById('sc-dev-reload')?.addEventListener('click',()=>location.reload());
  document.getElementById('sc-dev-reset')?.addEventListener('click',async()=>{
    await fetch('/reset',{method:'POST'});
    location.reload();
  });
  document.getElementById('sc-dev-player')?.addEventListener('change',e=>{
    const url=new URL(location.href);
    url.searchParams.set('as',e.target.value);
    location.assign(url.href);
  });
  errBtn?.addEventListener('click',()=>{
    drawer.hidden=!drawer.hidden;
    errBtn.setAttribute('aria-expanded',String(!drawer.hidden));
    if(!drawer.hidden)refreshErrors();
  });
  document.getElementById('sc-dev-close')?.addEventListener('click',()=>{
    drawer.hidden=true;
    errBtn?.setAttribute('aria-expanded','false');
  });
  document.getElementById('sc-dev-clear')?.addEventListener('click',async()=>{
    await fetch('/errors/clear',{method:'POST'});
    refreshErrors();
  });

  if(cfg.watch){
    const reloadEvents=new EventSource('/events');
    reloadEvents.addEventListener('reload',()=>location.reload());
  }
  refreshErrors();
  addEventListener('pagehide',stopWatch);
})();
</script>
</body>
</html>`;
}

function renderRuntimePage({ compiled, expected, parentOrigin, nativeCanvas }) {
  const nonce = crypto.randomBytes(18).toString('base64url');
  const deliveryNonce = 'lazy.' + crypto.randomBytes(12).toString('base64url');
  const config = JSON.stringify({
    parent: parentOrigin,
    audio: /\baudio\b/.test(compiled.javascript),
    nativeCanvas: Boolean(nativeCanvas),
    workerPrefixLines: WORKER_PREFIX_LINES,
    scriptLines: compiled.scriptLines,
    pdf: false,
    nodes: compiled.nodes,
    css: compiled.css,
    delivery: deliveryNonce,
    lazy: true,
    assetCountLimit: MAX_ASSETS,
    expected,
    assets: {}
  }).replace(/</g, '\\u003c');

  const host = HOST_JS.replace('/* PDF_RENDERER */', '');
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; worker-src 'self'; connect-src 'none'; font-src data:; img-src blob:; frame-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts allow-same-origin; frame-ancestors ${parentOrigin}`;
  const html = `<!doctype html><html><head><meta name=viewport content="width=device-width,initial-scale=1"><style nonce="${nonce}">html,body{margin:0;min-height:100%;background:${escapeHtml(compiled.background || '#ffffff')};font:18px system-ui}*{box-sizing:border-box}[hidden]{display:none!important}</style></head><body><div id=runtime-root></div><p id=runtime-status role=status></p><script nonce="${nonce}">const runtimeConfig=${config};\n${host}</script></body></html>`;
  return { html, csp };
}

function renderWorkerScript({ compiled, nativeCanvas }) {
  const lockdown = LOCKDOWN_JS.replace('/* NATIVE_CANVAS */false', nativeCanvas ? 'true' : 'false');
  return lockdown + '\n;\n' + SDK_JS + '\n;(async()=>{\n"use strict";\n' + compiled.javascript + '\n})();';
}

function listen(server, port = 0) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(server.address().port);
    });
  });
}

function defaultDataPath(entryPath) {
  const entryDir = path.dirname(entryPath);
  const rawBase = path.basename(entryPath);
  const safeBase = rawBase.replace(/[^a-zA-Z0-9._-]/g, '_');
  const suffix = safeBase === rawBase ? safeBase : `${safeBase}.${sha256Hex(rawBase).slice(0, 8)}`;
  return path.join(entryDir, `.supercanary-local.${suffix}.json`);
}

async function startRunner(options = {}) {
  const entryPath = path.resolve(options.entryPath);
  const entryDir = path.dirname(entryPath);
  const defaultAssets = path.join(entryDir, 'assets');
  const assetsDir = options.assetsDir !== undefined
    ? (options.assetsDir ? path.resolve(options.assetsDir) : null)
    : (fs.existsSync(defaultAssets) ? defaultAssets : null);
  const dataPath = options.dataPath ? path.resolve(options.dataPath) : defaultDataPath(entryPath);
  const ephemeral = Boolean(options.ephemeral);
  const frameless = Boolean(options.frameless);
  const nativeCanvas = options.nativeCanvas !== false;
  const watchEnabled = options.watch !== false;
  const watchFn = options.watchFn || fs.watch;

  let usersConfig = null;
  if (options.usersPath) {
    usersConfig = JSON.parse(fs.readFileSync(path.resolve(options.usersPath), 'utf8'));
  } else if (options.usersConfig) {
    usersConfig = options.usersConfig;
  }
  const players = buildPlayers(usersConfig);

  let current = {
    compiled: null,
    assets: new Map(),
    expected: {},
    warnings: [],
    compileError: null
  };
  const runtimeErrors = [];
  const reloadClients = new Set();
  const watchClients = new Set();

  function recordError(entry) {
    runtimeErrors.push({
      timestamp: new Date().toISOString(),
      ...entry
    });
    if (runtimeErrors.length > MAX_ERRORS) runtimeErrors.shift();
  }

  function broadcastSse(clients, eventName) {
    const chunk = `event: ${eventName}\ndata: {}\n\n`;
    for (const res of clients) {
      try {
        res.write(chunk);
      } catch {
        clients.delete(res);
      }
    }
  }

  let lastFingerprint = null;
  function reloadSource() {
    let entryHash = null;
    try {
      const rawBuf = fs.readFileSync(entryPath);
      entryHash = sha256Hex(rawBuf);
      const raw = rawBuf.toString('utf8');
      const compiled = entryPath.toLowerCase().endsWith('.json')
        ? compileHtml(JSON.parse(raw), entryPath)
        : compileHtml(raw, entryPath);
      const loadedAssets = loadAssets(assetsDir, compiled.manifest.assets);
      current = {
        compiled,
        assets: loadedAssets.assets,
        expected: loadedAssets.expected,
        warnings: loadedAssets.warnings,
        compileError: null
      };
    } catch (err) {
      current = {
        compiled: null,
        assets: new Map(),
        expected: {},
        warnings: [],
        compileError: String(err.message || err)
      };
    }
    const assetHashes = Array.from(current.assets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, entry]) => [name, sha256Hex(entry.buffer)]);
    const fingerprint = sha256Hex(canonicalJson({
      entryHash,
      assets: assetHashes,
      compileError: current.compileError
    }));
    const changed = lastFingerprint !== null && fingerprint !== lastFingerprint;
    lastFingerprint = fingerprint;
    return { changed };
  }

  reloadSource();

  const store = createStore({
    dataPath,
    ephemeral,
    usersConfig,
    players,
    getManifest: () => current.compiled?.manifest || {}
  });

  let parentPort = 0;
  let runtimePort = 0;
  let parentOrigin = '';
  let runtimeOrigin = '';

  const runtimeServer = http.createServer((req, res) => {
    if (req.headers.host !== `127.0.0.1:${runtimePort}`) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Forbidden host');
      return;
    }
    const url = new URL(req.url, runtimeOrigin);
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('x-dns-prefetch-control', 'off');

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end();
      return;
    }

    if (!current.compiled) {
      res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(current.compileError || 'App failed to compile');
      return;
    }

    if (url.pathname === '/worker.js') {
      const body = renderWorkerScript({ compiled: current.compiled, nativeCanvas });
      res.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'cross-origin-resource-policy': 'same-origin',
        'content-security-policy': "default-src 'none'; sandbox; frame-ancestors 'none'"
      });
      res.end(req.method === 'HEAD' ? '' : body);
      return;
    }

    if (url.pathname === '/') {
      const { html, csp } = renderRuntimePage({
        compiled: current.compiled,
        expected: current.expected,
        parentOrigin,
        nativeCanvas
      });
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': csp
      });
      res.end(req.method === 'HEAD' ? '' : html);
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  const parentServer = http.createServer(async (req, res) => {
    if (req.headers.host !== `127.0.0.1:${parentPort}`) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Forbidden host');
      return;
    }
    if (req.method === 'POST' && req.headers.origin !== parentOrigin) {
      sendJson(res, 403, { error: 'Forbidden origin' });
      return;
    }

    const url = new URL(req.url, parentOrigin);

    if (req.method === 'GET' && url.pathname === '/') {
      const requested = url.searchParams.get('as');
      const activeKey = players.some(p => p.key === requested)
        ? requested
        : (players[0]?.key || 'owner');
      const html = renderParentShell({
        title: current.compiled?.title || path.basename(entryPath),
        runtimeOrigin,
        players,
        activeKey,
        frameless,
        compileError: current.compileError,
        warnings: current.warnings,
        watch: watchEnabled,
        background: current.compiled?.background || '#ffffff'
      });
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer'
      });
      res.end(html);
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/assets/')) {
      const name = decodeURIComponent(url.pathname.slice('/assets/'.length));
      const asset = current.assets.get(name);
      if (!asset) {
        res.writeHead(404);
        res.end('Asset not found');
        return;
      }
      res.writeHead(200, {
        'content-type': asset.contentType,
        'content-length': String(asset.size),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff'
      });
      res.end(asset.buffer);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive'
      });
      res.write(': connected\n\n');
      reloadClients.add(res);
      req.on('close', () => reloadClients.delete(res));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/watch') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive'
      });
      res.write('event: ready\ndata: {}\n\n');
      watchClients.add(res);
      req.on('close', () => watchClients.delete(res));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/errors') {
      sendJson(res, 200, {
        compile_error: current.compileError,
        warnings: current.warnings,
        runtime_errors: runtimeErrors
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/errors/clear') {
      runtimeErrors.length = 0;
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/reset') {
      store.reset();
      broadcastSse(watchClients, 'changed');
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/bridge') {
      try {
        const body = await readJsonBody(req);
        const action = body.action;
        const payload = body.payload && typeof body.payload === 'object' ? body.payload : {};

        if (action === 'runtime_error') {
          recordError({
            code: payload.code || 'runtime_error',
            script: payload.script || null,
            line: payload.line || null,
            column: payload.column || null,
            message: payload.message || null
          });
          sendJson(res, 200, { recorded: true });
          return;
        }

        const player = players.find(p => p.key === body.as) || null;
        const activeUser = player ? player.user : null;
        const { result, mutated } = store.dispatch(action, payload, activeUser);
        if (mutated) broadcastSse(watchClients, 'changed');
        sendJson(res, 200, result);
      } catch (err) {
        const message = String(err.message || err);
        recordError({ code: 'bridge_error', message });
        sendJson(res, message === 'request_conflict' ? 409 : 400, { error: message });
      }
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  parentPort = await listen(parentServer, options.port || 0);
  runtimePort = await listen(runtimeServer, 0);
  parentOrigin = `http://127.0.0.1:${parentPort}`;
  runtimeOrigin = `http://127.0.0.1:${runtimePort}`;

  const watchers = new Set();
  let reloadTimer = null;
  function scheduleReload() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      const { changed } = reloadSource();
      if (changed) broadcastSse(reloadClients, 'reload');
    }, 80);
  }

  function isRelevantWatchEvent(dir, filename) {
    if (!filename) return true;
    const name = Buffer.isBuffer(filename) ? filename.toString('utf8') : String(filename);
    const base = path.basename(name);
    if (base.startsWith('.')) return false;
    if (dir === entryDir && base === path.basename(entryPath)) return true;
    if (assetsDir && dir === assetsDir && Object.hasOwn(EXT_TO_TYPE, path.extname(base).toLowerCase())) return true;
    return false;
  }

  if (watchEnabled) {
    const targets = [entryDir];
    if (assetsDir && assetsDir !== entryDir && fs.existsSync(assetsDir)) targets.push(assetsDir);
    for (const dir of targets) {
      try {
        const w = watchFn(dir, (_eventType, filename) => {
          if (isRelevantWatchEvent(dir, filename)) scheduleReload();
        });
        if (w && typeof w.on === 'function') {
          w.on('error', err => {
            recordError({ code: 'watch_error', message: String(err.message || err) });
            watchers.delete(w);
            try { w.close(); } catch {}
          });
        }
        if (w) watchers.add(w);
      } catch (err) {
        recordError({ code: 'watch_error', message: String(err.message || err) });
      }
    }
  }

  async function close() {
    clearTimeout(reloadTimer);
    for (const w of watchers) {
      try { w.close(); } catch {}
    }
    watchers.clear();
    for (const res of reloadClients) res.end();
    for (const res of watchClients) res.end();
    reloadClients.clear();
    watchClients.clear();
    await Promise.all([
      new Promise(resolve => parentServer.close(() => resolve())),
      new Promise(resolve => runtimeServer.close(() => resolve()))
    ]);
  }

  return {
    url: parentOrigin,
    runtimeOrigin,
    errorsUrl: `${parentOrigin}/errors`,
    dataPath: ephemeral ? null : dataPath,
    parentPort,
    runtimePort,
    close
  };
}

function parseCliArgs(argv) {
  const opts = {
    entryPath: null,
    assetsDir: undefined,
    dataPath: null,
    ephemeral: false,
    usersPath: null,
    port: 0,
    frameless: false,
    nativeCanvas: true,
    watch: true,
    json: false
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--assets') opts.assetsDir = argv[++i];
    else if (arg === '--data') opts.dataPath = argv[++i];
    else if (arg === '--users') opts.usersPath = argv[++i];
    else if (arg === '--port') opts.port = Number(argv[++i]);
    else if (arg === '--ephemeral') opts.ephemeral = true;
    else if (arg === '--frameless') opts.frameless = true;
    else if (arg === '--no-native-canvas') opts.nativeCanvas = false;
    else if (arg === '--no-watch') opts.watch = false;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node play.js <app.html|compiled.json> [--assets dir] [--data file] [--ephemeral] [--users config.json] [--port n] [--frameless] [--no-native-canvas] [--no-watch] [--json]');
      process.exit(0);
    } else if (!arg.startsWith('--') && !opts.entryPath) {
      opts.entryPath = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!opts.entryPath) {
    throw new Error('Missing app HTML file. Usage: node play.js <app.html|compiled.json>');
  }
  return opts;
}

if (require.main === module) {
  const opts = parseCliArgs(process.argv.slice(2));
  startRunner(opts)
    .then(runner => {
      if (opts.json) {
        console.log(JSON.stringify({
          url: runner.url,
          runtime_origin: runner.runtimeOrigin,
          errors_url: runner.errorsUrl
        }));
      } else {
        console.log(`SuperCanary local runner ready:`);
        console.log(`  App:     ${runner.url}`);
        console.log(`  Runtime: ${runner.runtimeOrigin} (isolated CSP)`);
        console.log(`  Errors:  ${runner.errorsUrl}`);
        console.log('Press Ctrl+C to stop. Trusted local source only.');
      }
      const shutdown = () => {
        runner.close().finally(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch(err => {
      console.error(err.message || err);
      process.exit(1);
    });
}

module.exports = { startRunner, compileHtml, loadAssets, createStore };
