'use strict';

function quietPrivateClientUi(window, document, readNoticeStore = () => null) {
  const V = window.Vencord || window.Equicord;
  if (!V?.Settings) return { ok:false, reason:'no settings' };
  const key='__orbPrivateClientQuietUi',styleId='orbfarmer-private-equicord-ui';
  if(window[key]?.version===3)return window[key].apply();
  window[key]?.stop?.();
  const css='.vc-notification-root,.vc-notice-container{display:none!important;pointer-events:none!important}';
  let stopped=false,pending=null,lastNotice=null,observer,noticeStore;
  const dismissed=new WeakSet();
  const mutedQueues=new Map();
  function apply(){
    if(stopped)return{ok:false,reason:'stopped'};
    let changed=false;

    if(V.Settings.autoUpdateNotification!==false){V.Settings.autoUpdateNotification=false;changed=true;}
    if(V.Settings.plugins&&typeof V.Settings.plugins==='object'){
      V.Settings.plugins.NewPluginsManager ||= {};
      if(V.Settings.plugins.NewPluginsManager.enabled!==false){V.Settings.plugins.NewPluginsManager.enabled=false;changed=true;}
    }
    const n=V.Settings.notifications;
    if(n&&typeof n==='object'){
      if(n.useNative!=='never'){n.useNative='never';changed=true;}
      if(n.missed!==false){n.missed=false;changed=true;}
    }
    let style=document.getElementById(styleId);
    if(!style){style=document.createElement('style');style.id=styleId;style.textContent=css;(document.head||document.documentElement).append(style);changed=true;}

    for(const title of document.querySelectorAll?.('.vc-new-plugins-title')||[]){
      const modal=title.closest?.('[role="dialog"]');
      if(!modal||dismissed.has(modal)||!modal.querySelector('.vc-new-plugins-grid'))continue;
      const closes=[...modal.querySelectorAll('button[type="button"][aria-label]')].filter(n=>[...n.classList].some(c=>c.startsWith('icon-only_'))&&!n.textContent.trim()&&n.querySelector('svg'));
      if(closes.length===1){dismissed.add(modal);try{closes[0].click();changed=true;}catch{}}
    }

    for(const root of document.querySelectorAll?.('.vc-notification-root')||[]){
      const close=root.querySelector('button.vc-notification-close-btn');
      if(!dismissed.has(root)&&close?.querySelector('svg[aria-labelledby="vc-notification-dismiss-title"]')&&typeof close.click==='function'){
        dismissed.add(root);try{close.click();changed=true;}catch{}
      }
    }
    const notices=V.Api?.Notices;
    const queue=notices?.noticesQueue;
    if(Array.isArray(queue)){
      if(queue.length){queue.splice(0);changed=true;}
      if(!mutedQueues.has(queue)){

        const descriptor=Object.getOwnPropertyDescriptor(queue,'push'),discard=()=>queue.length;
        try{Object.defineProperty(queue,'push',{value:discard,configurable:true,writable:true});mutedQueues.set(queue,{descriptor,discard});changed=true;}catch{}
      }
    }
    const current=notices?.currentNotice;

    if(current!=null&&current!==lastNotice&&typeof notices.popNotice==='function'){
      let notice;try{noticeStore ||= readNoticeStore();if(typeof noticeStore?.getCurrentNotice==='function')notice=noticeStore.getCurrentNotice();}catch{}
      if(notice?.id==null||notice.id==='EquicordNotice'){
        lastNotice=current;try{notices.popNotice();changed=true;}catch{}
      }
    }
    return{ok:true,already:!changed,confirmed:!!document.getElementById(styleId)&&n?.useNative==='never'};
  }
  function schedule(){if(stopped||pending!==null)return;pending=window.setTimeout(()=>{pending=null;try{apply();}catch{}},50);}
  function stop(){stopped=true;observer?.disconnect();if(pending!==null)window.clearTimeout(pending);pending=null;
    for(const [queue,{descriptor,discard}]of mutedQueues)if(queue.push===discard){if(descriptor)Object.defineProperty(queue,'push',descriptor);else delete queue.push;}mutedQueues.clear();
    document.getElementById(styleId)?.remove();window.removeEventListener('pagehide',stop);if(window[key]?.stop===stop)delete window[key];}
  const result=apply();
  observer=new window.MutationObserver(schedule);observer.observe(document.documentElement,{childList:true,subtree:true});
  window.addEventListener('pagehide',stop,{once:true});window[key]={version:3,apply,stop};
  return result;
}

module.exports={quietPrivateClientUi};
