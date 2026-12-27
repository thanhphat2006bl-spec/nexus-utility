'use strict';

async function installAssetClock(entries,effects){
 const timelines=new Map(),decoders=[];
 for(const entry of entries){
  const type=entry.type.split(';')[0];
  if(type==='image/svg+xml'){if(entry.animatedSvg)throw Error('This animated SVG cannot be exported faithfully yet.');continue;}
  if(!['image/gif','image/webp','image/png','image/avif'].includes(type))continue;
  if(!globalThis.ImageDecoder||!await ImageDecoder.isTypeSupported(type))throw Error('This version of Chromium cannot decode the profile animation.');
  const response=await fetch(entry.url,{credentials:'omit'});if(!response.ok)throw Error('Profile artwork is unavailable.');
  const decoder=new ImageDecoder({data:await response.arrayBuffer(),type,preferAnimation:true});await decoder.tracks.ready;await decoder.completed;
  const track=decoder.tracks.selectedTrack,count=track?.frameCount||1;
  if(count===1){decoder.close();continue;}if(count>2000)throw Error('This profile animation has too many source frames.');
  const frames=[];let duration=0;
  for(let i=0;i<count;i++){const {image}=await decoder.decode({frameIndex:i,completeFramesOnly:true});let ms=image.duration/1000;image.close();if(!Number.isFinite(ms)||ms<=10)ms=100;frames.push({at:duration});duration+=ms;}
  timelines.set(entry.url,{decoder,frames,duration,plays:Number.isFinite(track.repetitionCount)?track.repetitionCount+1:0,images:new Map()});decoders.push(decoder);
 }
 const active=(effect,time)=>{const age=time-effect.start;if(age<0)return null;if(!effect.loop)return age<effect.duration?age:null;if(!effect.loopDelay)return age;const phase=age%(effect.duration+effect.loopDelay);return phase<effect.duration?phase:null;};
 const indexAt=(t,time)=>{if(t.plays>0&&time>=t.duration*t.plays)return t.frames.length-1;const phase=time%t.duration;let index=0;for(let i=1;i<t.frames.length;i++){if(t.frames[i].at>phase)break;index=i;}return index;};
 const root=document.getElementById('export-card'),slots=[];
 const old=document.getElementById('pm-effects'),replacement=old.cloneNode(false);old.replaceWith(replacement);
 for(const effect of effects){const node=document.createElement('img');node.alt='';node.draggable=false;node.style.zIndex=effect.zIndex;node.dataset.effectSource=effect.src;replacement.append(node);slots.push({node,url:effect.src,effect});}
 for(const node of root.querySelectorAll('img:not([data-effect-source])')){const url=node.getAttribute('src');if(node.getClientRects().length&&timelines.has(url))slots.push({node,url});}
 const banner=document.getElementById('pm-banner'),bannerUrl=getComputedStyle(banner).backgroundImage.match(/^url\(["']?(.*?)["']?\)$/)?.[1];
 if(timelines.has(bannerUrl))slots.push({node:banner,url:bannerUrl,background:true});
 const animations=root.getAnimations({subtree:true}).filter(a=>a.effect?.target?.getClientRects().length);for(const animation of animations)animation.pause();
 const imageFor=async(url,time,used)=>{
  const t=timelines.get(url);if(!t)return url;const index=indexAt(t,time);let indexes=used.get(t);if(!indexes){indexes=new Set();used.set(t,indexes);}indexes.add(index);if(t.images.has(index))return t.images.get(index);
  const {image}=await t.decoder.decode({frameIndex:index,completeFramesOnly:true});const canvas=new OffscreenCanvas(image.displayWidth,image.displayHeight);canvas.getContext('2d').drawImage(image,0,0);image.close();
  const current=URL.createObjectURL(await canvas.convertToBlob({type:'image/png'}));t.images.set(index,current);return current;
 };
 const backgrounds=new Map();
 const seek=async time=>{
  const used=new Map(),pending=[];
  for(const slot of slots){const at=slot.effect?active(slot.effect,time):time;slot.node.hidden=at===null;if(at===null)continue;const url=await imageFor(slot.url,at,used);
   if(slot.background){let image=backgrounds.get(slot.url);if(!image){image=new Image();backgrounds.set(slot.url,image);}image.src=url;slot.node.style.backgroundImage='url("'+url+'")';pending.push(image.decode());}
   else{if(slot.node.getAttribute('src')!==url)slot.node.src=url;pending.push(slot.node.decode());}
  }
  for(const a of animations)a.currentTime=time;await Promise.all(pending);await new Promise(r=>requestAnimationFrame(r));for(const t of timelines.values())for(const[index,url]of t.images)if(!used.get(t)?.has(index)){URL.revokeObjectURL(url);t.images.delete(index);}
 };
 const animatedAssets=new Set(slots.filter(s=>timelines.has(s.url)).map(s=>s.url)).size;
 const staticProfile=animatedAssets===0&&animations.length===0&&effects.length===0;
 const stateKey=time=>JSON.stringify([slots.map(s=>{const at=s.effect?active(s.effect,time):time;return at===null?-1:timelines.has(s.url)?indexAt(timelines.get(s.url),at):0;}),animations.length?time:null]);
 window.profileGifClock={seek,stateKey,static:staticProfile,dispose:()=>{for(const t of timelines.values())for(const url of t.images.values())URL.revokeObjectURL(url);for(const d of decoders)d.close();}};
 await seek(0);return{static:staticProfile,animatedAssets,cssAnimations:animations.length,layers:effects.length};
}
module.exports={installAssetClock};
