'use strict';

((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ProfileMakerEffects = api;
})(globalThis, () => {
  const sources=item=>[...new Set(item.type==='effect'||Array.isArray(item.effects)?(item.effects||[]).map(e=>e.src):item.animatedUrl?[item.animatedUrl]:[])];
  const cancelled=()=>Object.assign(new Error('Đã hủy chuẩn bị bản xem trước'),{name:'AbortError'});
  function validAsset(src){
    let url;try{url=new URL(src);}catch{throw Error('Tài nguyên xem trước không hợp lệ');}
    if(url.protocol!=='https:'||url.hostname!=='cdn.discordapp.com'||url.port||url.username||url.password||!/^\/(assets\/|media\/v1\/collectibles-shop\/)/.test(url.pathname))throw Error('Tài nguyên xem trước không hợp lệ');
  }
  async function decodeFrame(blob,{image,signal}={}){
    const url=URL.createObjectURL(blob);let n,abort,released=false;
    const release=()=>{if(released)return;released=true;n?.remove();n?.removeAttribute?.('src');URL.revokeObjectURL(url);};
    try{
      n=image?image(url):new Image();if(!image)n.src=url;
      if(signal?.aborted)throw cancelled();
      await Promise.race([n.decode(),new Promise((_,reject)=>{if(signal){abort=()=>{release();reject(cancelled());};signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();}})]);
      if(signal?.aborted)throw cancelled();
      return{node:n,url,release};
    }catch(e){release();throw e;}finally{if(abort)signal.removeEventListener('abort',abort);}
  }
  function createAssetCache({maxBytes=64*1024*1024,maxEntries=32,concurrency=3}={}){
    const ready=new Map(),pending=new Map(),queue=[];let bytes=0,active=0,closed=false;
    const size=blob=>Number(blob.size)||0;
    function remember(src,blob){
      if(size(blob)>maxBytes)return;
      ready.set(src,blob);bytes+=size(blob);
      while(ready.size>maxEntries||bytes>maxBytes){const key=ready.keys().next().value;bytes-=size(ready.get(key));ready.delete(key);}
    }
    async function load(entry){
      const {signal}=entry.controller;let frame;
      try{
        const response=await fetch(entry.src,{signal,credentials:'omit',referrerPolicy:'no-referrer'});
        if(!response.ok)throw Error('Tài nguyên xem trước không khả dụng');
        const blob=await response.blob();if(signal.aborted||closed)throw cancelled();
        frame=await decodeFrame(blob,{signal});
        if(signal.aborted||closed)throw cancelled();frame.release();frame=null;remember(entry.src,blob);entry.resolve(blob);
      }catch(e){frame?.release();entry.reject(e);}
      finally{
        if(pending.get(entry.src)===entry)pending.delete(entry.src);
        active--;pump();
      }
    }
    function pump(){
      while(!closed&&active<concurrency&&queue.length){
        const priority=queue.findIndex(e=>e.priority),index=priority>=0?priority:0;

        if(!queue[index].priority&&active>=Math.max(1,concurrency-1))break;
        const [entry]=queue.splice(index,1);entry.started=true;active++;void load(entry);
      }
    }
    function get(src,priority){
      if(closed)return Promise.reject(cancelled());
      try{validAsset(src);}catch(e){return Promise.reject(e);}
      if(ready.has(src)){const blob=ready.get(src);ready.delete(src);ready.set(src,blob);return Promise.resolve(blob);}
      let entry=pending.get(src);
      if(entry){if(priority){entry.priority=true;if(!entry.started){queue.splice(queue.indexOf(entry),1);queue.unshift(entry);pump();}}return entry.promise;}
      entry={src,priority,controller:new AbortController(),started:false};entry.promise=new Promise((resolve,reject)=>{entry.resolve=resolve;entry.reject=reject;});
      pending.set(src,entry);priority?queue.unshift(entry):queue.push(entry);pump();return entry.promise;
    }
    function cancelQueued({includePriority=false}={}){
      for(let i=queue.length-1;i>=0;i--){const entry=queue[i];if(entry.priority&&!includePriority)continue;queue.splice(i,1);entry.controller.abort();entry.reject(cancelled());if(pending.get(entry.src)===entry)pending.delete(entry.src);}
    }
    function cancelPending(){cancelQueued({includePriority:true});for(const entry of pending.values()){entry.controller.abort();entry.reject(cancelled());}pending.clear();}
    return Object.freeze({
      prepare:(item,{priority=false}={})=>Promise.all(sources(item).map(async src=>[src,await get(src,priority)])).then(entries=>new Map(entries)),
      acquire:async(src,blob,{signal}={})=>{
        if(closed||signal?.aborted)throw cancelled();validAsset(src);

        return decodeFrame(blob||await get(src,true),{signal});
      },
      has:item=>sources(item).every(src=>ready.has(src)),cancelQueued,cancelPending,
      dispose:()=>{closed=true;cancelPending();ready.clear();bytes=0;},
      get stats(){return{entries:ready.size,bytes,active,queued:queue.length};},
    });
  }
  function play(root, item, { image, reducedMotion = false, className = '', introDelay = 500, minVisibleRatio=.5, assets=null, assetCache=null } = {}) {
    let stopped = false, generation=0, running=false, prepared=null, frame=null,preparing=null;
    const doc=root.ownerDocument||document;
    const controller = new AbortController(), timers = new Set(), frames = new Set();
    const later = (fn, delay) => { const timer = setTimeout(() => { timers.delete(timer); if (!stopped) fn(); }, delay); timers.add(timer); };
    const laterAt=(fn,at)=>later(fn,Math.max(0,at-performance.now()));
    const release=frame=>{frames.delete(frame);frame.release();};
    const node = src => { const n = image(src); n.className = className; return n; };
    const poster = item.reducedMotionUrl || item.staticUrl;
    const showPoster=()=>{root.replaceChildren();if(poster)root.append(node(poster));};
    root.classList.remove('asset-unavailable');showPoster();
    root.dataset.playback = reducedMotion ? 'static' : 'loading';
    let inView=typeof IntersectionObserver!=='function';
    const exposed=()=>!stopped&&doc.visibilityState!=='hidden'&&inView&&root.isConnected;
    function reset(){
      generation++;running=false;
      preparing?.abort();preparing=null;
      if(frame!==null)cancelAnimationFrame(frame);frame=null;
      for(const timer of timers)clearTimeout(timer);timers.clear();
      for(const frame of frames)frame.release();frames.clear();
      showPoster();
    }
    function present(){
      if(stopped||reducedMotion||!prepared)return;
      if(!exposed()){
        if(running)reset();
        root.dataset.playback='waiting';return;
      }
      if(running)return;
      running=true;const current=++generation;preparing=new AbortController();const signal=preparing.signal;root.dataset.playback='waiting';
      const valid=()=>current===generation&&exposed();
      const obtain=async effect=>{
        const f=assetCache?await assetCache.acquire(effect.src,prepared.get(effect.src),{signal}):await decodeFrame(prepared.get(effect.src),{image,signal});
        if(!valid()){f.release();return null;}frames.add(f);
        f.node.className=className;f.node.alt='';f.node.draggable=false;
        f.node.style.zIndex=effect.zIndex;f.node.dataset.effectSource=effect.src;return f;
      };
      const failed=()=>{if(valid()){root.dataset.playback='unavailable';root.classList.add('asset-unavailable');}};
      function launch(effect,f,at){
        if(!valid()){release(f);return;}root.append(f.node);

        if(effect.loop&&!effect.loopDelay)return;
        laterAt(()=>release(f),at+effect.duration);
        if(effect.loop){
          const period=effect.duration+effect.loopDelay;let nextAt=at+period;
          while(nextAt<performance.now())nextAt+=period;
          laterAt(()=>begin(effect,nextAt),nextAt);
        }
      }
      function begin(effect,at){
        if(!valid())return;
        void obtain(effect).then(f=>{if(!f)return;
          if((!effect.loop||effect.loopDelay>0)&&performance.now()>=at+effect.duration){
            release(f);if(effect.loop){const period=effect.duration+effect.loopDelay;let nextAt=at+period;while(nextAt<performance.now())nextAt+=period;laterAt(()=>begin(effect,nextAt),nextAt);}return;
          }
          launch(effect,f,at);
        }).catch(failed);
      }
      const immediate=(item.effects||[]).filter(effect=>effect.start===0);
      void Promise.all(immediate.map(obtain)).then(initial=>{
        if(!valid())return;

        frame=requestAnimationFrame(()=>{frame=null;later(()=>{
          if(!valid()){present();return;}
          const epoch=performance.now();root.replaceChildren();root.classList.remove('asset-unavailable');root.dataset.playback='playing';
          for(let i=0;i<initial.length;i++)launch(immediate[i],initial[i],epoch);
          for(const effect of item.effects||[])if(effect.start>0)laterAt(()=>begin(effect,epoch+effect.start),epoch+effect.start);
        },introDelay);});
      }).catch(()=>{if(valid()){for(const f of frames)f.release();frames.clear();running=false;failed();}});
    }
    const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
      inView=entries.some(e=>e.target===root&&e.isIntersecting&&e.intersectionRatio>0&&e.intersectionRatio>=minVisibleRatio);present();
    },{threshold:minVisibleRatio?[0,minVisibleRatio]:[0,.0001]}):null;
    if(!reducedMotion){observer?.observe(root);doc.addEventListener('visibilitychange',present);}
    async function load(src) {
      validAsset(src);
      const response = await fetch(src, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!response.ok) throw Error('Tài nguyên hiệu ứng không khả dụng');
      const blob = await response.blob();
      if (stopped) return null;
      const check=await decodeFrame(blob,{signal:controller.signal});check.release();
      return stopped ? null : blob;
    }
    async function start() {
      try {
        const blobs = assets?await assets:new Map(await Promise.all(sources(item).map(async src => [src, await load(src)])));
        if (stopped) return;
        prepared=blobs;present();
      } catch (e) {
        if (!stopped && e.name !== 'AbortError') { root.dataset.playback = 'unavailable'; root.classList.add('asset-unavailable'); }
      }
    }
    if (!reducedMotion) void start();
    return () => {
      stopped = true; controller.abort();observer?.disconnect();doc.removeEventListener('visibilitychange',present);
      reset();prepared=null;
      root.replaceChildren(); root.classList.remove('asset-unavailable');delete root.dataset.playback;
    };
  }
  return Object.freeze({ play, createAssetCache });
});
