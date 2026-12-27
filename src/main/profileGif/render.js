'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {Worker}=require('node:worker_threads'),{pathToFileURL}=require('node:url');
const {pageHtml,compactBio}=require('./page.cjs'),{readTypography,validateTypography}=require('./typography.cjs'),{installAssetClock}=require('./asset-clock');
const {exportOptions,applyPresentation}=require('./options'),{addInteriorBranding}=require('./branding.cjs');
const {bounds,union,rgba}=require('./encoder-worker'),{GifReader}=require('../vendor/omggif.cjs');
const pause=ms=>new Promise(r=>setTimeout(r,ms)),WIDTH=768,FPS=12,DURATION=10000;
function bitmapFormat(nativeImage){

 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNocFBoAAADhQFhC+q+qAAAAABJRU5ErkJggg==','base64'),actual=nativeImage.createFromBuffer(png).toBitmap();
 for(const [order,premultiplied,expected]of [['rgba',false,[128,64,32,128]],['bgra',false,[32,64,128,128]],['rgba',true,[64,32,16,128]],['bgra',true,[16,32,64,128]]])if(expected.every((n,i)=>Math.abs(actual[i]-n)<=1))return{order,premultiplied};
 throw Error('This platform’s image pixel format is unsupported.');
}
function allowed(url){try{const u=new URL(url);return u.protocol==='https:'&&u.hostname==='cdn.discordapp.com'&&!u.port&&!u.username&&!u.password&&/^\/(?:assets\/|avatars\/|banners\/|avatar-decoration-presets\/|media\/v1\/collectibles-shop\/|badge-icons\/|clan-badges\/|embed\/avatars\/)/.test(u.pathname);}catch{return false;}}
function assetUrls(data){const p=data.profile,o=exportOptions(data.renderOptions?.exportOptions),values=[p.avatarUrl,p.bannerUrl,...(o.tag?[p.currentTag?.badgeUrl]:[]),...(o.badges?(p.badges||[]).map(b=>b.iconUrl):[])];for(const i of data.items){values.push(i.staticUrl,i.animatedUrl,i.reducedMotionUrl);for(const l of i.layers||[])values.push(l.src);for(const e of i.effects||[])values.push(e.src);}return [...new Set(values.filter(Boolean))];}
function workerClient(){
 const worker=new Worker(path.join(__dirname,'encoder-worker.js')),waiting=new Map();let serial=0;
 const fail=error=>{for(const pending of waiting.values()){clearTimeout(pending.timer);pending.reject(error);}waiting.clear();};
 worker.on('error',fail);worker.on('exit',()=>fail(Error('Profile GIF encoder closed.')));worker.on('message',m=>{const p=waiting.get(m.id);if(!p)return;waiting.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error)):p.resolve(m.result);});
 return{worker,call:(kind,data={})=>new Promise((resolve,reject)=>{const id=++serial,timer=setTimeout(()=>{waiting.delete(id);reject(Error('Profile GIF encoding timed out.'));},120000);waiting.set(id,{resolve,reject,timer});worker.postMessage({id,kind,...data});}),close:async()=>{fail(Error('Profile GIF export cancelled.'));await worker.terminate();}};
}
async function renderGif(data,scratch,{signal,onProgress=()=>{},readAsset,electron:injected}={}){
 const {BrowserWindow,nativeImage,net}=injected||require('electron'),pixelFormat=bitmapFormat(nativeImage),options=exportOptions(data.renderOptions?.exportOptions);data={...data,profile:{...data.profile,bio:compactBio(data.profile.bio)}};
 await fs.mkdir(scratch,{recursive:true});let win,encoder;const assets=new Map();
 const abort=()=>{try{if(win&&!win.isDestroyed())win.destroy();}catch{}void encoder?.close().catch(()=>{});};signal?.addEventListener('abort',abort,{once:true});
 const check=()=>signal?.throwIfAborted();
 try{
  check();onProgress({stage:'artwork',progress:0});let mediaBytes=0;
  for(const url of assetUrls(data)){
   check();let asset;
   if(/^data:image\/(?:png|jpeg|gif);base64,/.test(url)){const m=/^data:(image\/(?:png|jpeg|gif));base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);if(!m||url.length>14000000)throw Error('Invalid saved profile image.');asset={bytes:Buffer.from(m[2],'base64'),type:m[1]};}
   else{
    if(!allowed(url))throw Error('Unsupported profile artwork.');
    if(readAsset)asset=await readAsset(url,signal);
    else{const response=await net.fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal});if(!response.ok)throw Error('A profile image could not be downloaded ('+response.status+').');if(Number(response.headers.get('content-length'))>32*1024*1024)throw Error('Profile artwork is too large.');asset={bytes:Buffer.from(await response.arrayBuffer()),type:response.headers.get('content-type')?.split(';')[0]};}
   }
   if(!asset?.bytes?.length||asset.bytes.length>32*1024*1024||!/^image\/(?:png|jpeg|gif|webp|svg\+xml|avif)$/.test(asset.type))throw Error('Unsupported profile image.');
   mediaBytes+=asset.bytes.length;if(mediaBytes>80*1024*1024)throw Error('Too much profile artwork.');assets.set(url,asset);
  }
  check();onProgress({stage:'setup',progress:.08});
  const renderer=path.resolve(__dirname,'../../renderer');
  const entry=path.join(scratch,'export.html');await fs.writeFile(entry,pageHtml({base:pathToFileURL(renderer+path.sep).href,data,embeddedApi:true}),'utf8');
  win=new BrowserWindow({width:800,height:1100,useContentSize:true,show:false,paintWhenInitiallyHidden:true,transparent:true,backgroundColor:'#00000000',webPreferences:{offscreen:true,contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false,partition:'profile-gif-'+crypto.randomUUID()}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());win.webContents.session.setPermissionRequestHandler((_w,_p,callback)=>callback(false));
  const allowedRoots=[renderer,path.resolve(renderer,'../shared')].map(p=>pathToFileURL(p+path.sep).href);
  win.webContents.session.webRequest.onBeforeRequest((details,callback)=>{const url=details.url;callback({cancel:details.method!=='GET'||!(url===pathToFileURL(entry).href||allowedRoots.some(root=>url.startsWith(root))||assets.has(url)||url.startsWith('data:image/')||url.startsWith('blob:'))});});
  await win.webContents.session.protocol.handle('https',async request=>{const a=assets.get(request.url);return a?new Response(a.bytes,{headers:{'content-type':a.type,'access-control-allow-origin':'*'}}):new Response('Unknown export image',{status:403});});
  await win.loadFile(entry);check();const js=code=>win.webContents.executeJavaScript(code);
  win.webContents.debugger.attach('1.3');const send=(name,value)=>win.webContents.debugger.sendCommand(name,value);
  await send('Emulation.setDefaultBackgroundColorOverride',{color:{r:0,g:0,b:0,a:0}});await send('Emulation.setDeviceMetricsOverride',{width:800,height:1100,deviceScaleFactor:3,mobile:false});
  await js('ProfileMaker.open('+JSON.stringify(data.profile.id)+',document.getElementById("host"))');
  for(let i=0;i<200;i++){check();if(await js('!document.getElementById("pm-workspace").hidden'))break;await pause(25);}
  assert(await js('!document.getElementById("pm-workspace").hidden'),'The profile preview could not load.');
  await js('document.fonts.ready');
  const presence=await js('(()=>{const s=getComputedStyle(document.querySelector("#pm-profile .presence"));return{s:s.boxShadow,w:s.width,h:s.height};})()');
  await js('(()=>{const view=document.getElementById("pm-view"),box=document.createElement("div");box.id="export-card";view.append(box);box.append(view.querySelector(".pm-profile-fit"));document.body.classList.add("exporting");document.getElementById("export-card").getBoundingClientRect();return document.fonts.ready;})()');
  const presentation=await js('('+applyPresentation.toString()+')('+JSON.stringify(options)+')');
  const brandingInput={logo:pathToFileURL(path.join(renderer,'assets/profile-gif/premium-orb.png')).href};
  let branding=options.watermark?await js('('+addInteriorBranding.toString()+')('+JSON.stringify(brandingInput)+')'):null;
  const ready='[...document.getElementById("export-card").querySelectorAll("img")].filter(i=>i.getClientRects().length).every(i=>i.complete&&i.naturalWidth)';
  for(let i=0;i<200;i++){check();if(await js(ready))break;await pause(25);}assert(await js(ready),'Some profile artwork could not load.');
  const boxScript='(()=>{const r=document.getElementById("export-card").getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)};})()';
  let box=await js(boxScript);assert(box.width>300&&box.width<1600&&box.height>180&&box.height<1000,'The profile is too large to export.');
  await send('Emulation.setDeviceMetricsOverride',{width:box.width,height:box.height,deviceScaleFactor:3,mobile:false});await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');box=await js(boxScript);
  if(branding){branding=await js('('+addInteriorBranding.toString()+')('+JSON.stringify({...brandingInput,refresh:true})+')');box=await js(boxScript);}
  await js('document.fonts.ready');const typography=await js('('+readTypography.toString()+')()');validateTypography(typography,data.profile.nameStyle?.fontId??null);
  assert.deepEqual(await js('(()=>{const s=getComputedStyle(document.querySelector("#pm-profile .presence"));return{s:s.boxShadow,w:s.width,h:s.height};})()'),presence,'The native status outline changed.');
  const entries=[...assets].map(([url,a])=>({url,type:a.type,animatedSvg:a.type==='image/svg+xml'&&/<animate(?:Motion|Transform)?\b|@keyframes|\banimation\s*:/i.test(a.bytes.toString('utf8'))}));
  const effects=data.items.find(i=>i.type==='effect'&&i.skuId===data.profile.slots.effect)?.effects||[];
  const motion=await js('('+installAssetClock.toString()+')('+JSON.stringify(entries)+','+JSON.stringify(effects)+')');
  encoder=workerClient();const count=motion.static?1:120,frames=[],seen=new Map();let sourceBox=null,samples=[];
  for(let i=0;i<count;i++){
   check();const at=i/FPS*1000,key=await js('window.profileGifClock.stateKey('+at+')');let file=seen.get(key);
   if(!file){
    await js('window.profileGifClock.seek('+at+')');const png=Buffer.from((await send('Page.captureScreenshot',{format:'png',clip:{...box,scale:1},captureBeyondViewport:true,fromSurface:true,optimizeForSpeed:true})).data,'base64');
    const image=nativeImage.createFromBuffer(png),size=image.getSize(),bitmap=image.toBitmap();const alpha=await encoder.call('bounds',{bitmap,width:size.width,height:size.height});sourceBox=union(sourceBox,alpha);
    const pixels=rgba(bitmap,pixelFormat),stride=Math.max(1,Math.floor(size.width*size.height/4000));for(let pixel=0;pixel<size.width*size.height;pixel+=stride){const p=pixel*4;if(pixels[p+3]>=128)samples.push(pixels[p],pixels[p+1],pixels[p+2],255);}
    file=path.join(scratch,'capture-'+frames.length+'.png');await fs.writeFile(file,png);seen.set(key,file);
   }
   frames.push({file,at});onProgress({stage:'render',progress:.12+.5*(i+1)/count});
  }
  assert(sourceBox,'The profile is empty.');

  assert.equal((await js('window.exportErrors||[]')).length,0,'The profile preview reported an error.');await js('window.profileGifClock.dispose()');win.destroy();win=null;
  const prepared=new Map();let gifBox=null,preparedSize;
  for(const file of seen.values()){
   check();const image=nativeImage.createFromBuffer(await fs.readFile(file)).crop(sourceBox),size=image.getSize(),height=Math.max(1,Math.round(size.height*WIDTH/size.width)),resized=image.resize({width:WIDTH,height,quality:'best'});
   preparedSize=resized.getSize();const bitmap=resized.toBitmap();gifBox=union(gifBox,await encoder.call('bounds',{bitmap,width:WIDTH,height}));const target=file+'.prepared.png';await fs.writeFile(target,resized.toPNG());prepared.set(file,target);
  }
  assert(gifBox,'The GIF has no visible pixels.');const height=Math.max(1,Math.round(gifBox.height*WIDTH/gifBox.width));
  await encoder.call('start',{samples:Uint8Array.from(samples),pixelFormat});samples=null;
  for(let i=0;i<frames.length;i++){
   check();const original=nativeImage.createFromBuffer(await fs.readFile(prepared.get(frames[i].file))).crop(gifBox),size=original.getSize(),image=size.width===WIDTH?original:original.resize({width:WIDTH,height,quality:'best'});
   const delay=motion.static?DURATION:Math.round((i+1)*DURATION/frames.length/10)*10-Math.round(i*DURATION/frames.length/10)*10;
   await encoder.call('frame',{bitmap:image.toBitmap(),width:WIDTH,height,delay,...(size.width!==WIDTH?{alphaSource:original.toBitmap(),sourceWidth:size.width,sourceHeight:size.height}:{})});onProgress({stage:'encode',progress:.65+.33*(i+1)/frames.length});
  }
  const encoded=await encoder.call('finish'),bytes=Buffer.from(encoded.bytes),gif=new GifReader(bytes);assert.equal(gif.width,WIDTH);assert.equal(gif.height,height);assert.equal(gif.loopCount(),0);assert.equal(gif.numFrames(),frames.length);assert.equal(Array.from({length:gif.numFrames()},(_,i)=>gif.frameInfo(i).delay*10).reduce((a,b)=>a+b,0),DURATION);
  assert.deepEqual(encoded.alphaUnion,{x:0,y:0,width:WIDTH,height},'The GIF retained empty transparent margins.');
  onProgress({stage:'done',progress:1});return{bytes,width:WIDTH,height,static:motion.static,frames:gif.numFrames(),durationMs:DURATION,transparent:true,typography,motion,sourceBox,gifBox,pixelFormat,presentation,branding,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
 }finally{signal?.removeEventListener('abort',abort);if(win&&!win.isDestroyed())win.destroy();await encoder?.close();}
}
module.exports={renderGif,allowed,assetUrls,bitmapFormat,WIDTH,FPS,DURATION};
