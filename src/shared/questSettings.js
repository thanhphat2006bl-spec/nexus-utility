'use strict';

(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.QuestSettings=api;})(typeof globalThis==='object'?globalThis:this,function(){
  const ORDER=Object.freeze(['reward','speed','date']);
  const KEYS=Object.freeze(['queueAllOnLaunch','autoQueueNew','autoClaim','queueOrder','orbOnly']);
  const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
  function order(value){const out=[];for(const key of Array.isArray(value)?value:[])if(ORDER.includes(key)&&!out.includes(key))out.push(key);for(const key of ORDER)if(!out.includes(key))out.push(key);return out;}
  function defaults(global={}){return{queueAllOnLaunch:global.queueAllOnLaunch===true,autoQueueNew:global.autoQueueNew!==false,autoClaim:global.autoClaim===true,queueOrder:order(global.queueOrder),orbOnly:global.orbOnly!==false};}
  function preferences(global,raw){const result={enabled:false,...defaults(global)};if(!object(raw))return result;result.enabled=raw.enabled===true;for(const key of KEYS){if(key==='queueOrder'){if(Array.isArray(raw[key]))result[key]=order(raw[key]);}else if(typeof raw[key]==='boolean')result[key]=raw[key];}return result;}
  function resolve(global,raw){const p=preferences(global,raw);return p.enabled?{queueAllOnLaunch:p.queueAllOnLaunch,autoQueueNew:p.autoQueueNew,autoClaim:p.autoClaim,queueOrder:[...p.queueOrder],orbOnly:p.orbOnly}:defaults(global);}
  function accountPreferences(global,account){
    const raw=account?.questSettings,p=preferences(global,raw);
    if(typeof raw?.orbOnly==='boolean')return p;

    if(account?.orbOnly===false){if(p.enabled)p.orbOnly=false;else if(defaults(global).orbOnly)return{enabled:true,...defaults(global),orbOnly:false};}
    return p;
  }
  function resolveAccount(global,account){return resolve(global,accountPreferences(global,account));}
  function update(global,raw,patch){
    if(!object(patch))throw new Error('Cài đặt nhiệm vụ không hợp lệ.');
    for(const key of Object.keys(patch))if(key!=='enabled'&&!KEYS.includes(key))throw new Error('Chỉ có thể ghi đè các cài đặt nhiệm vụ.');
    for(const key of ['enabled','queueAllOnLaunch','autoQueueNew','autoClaim','orbOnly'])if(Object.hasOwn(patch,key)&&typeof patch[key]!=='boolean')throw new Error('Cài đặt nhiệm vụ không hợp lệ: '+key+'.');
    if(Object.hasOwn(patch,'queueOrder')&&(!Array.isArray(patch.queueOrder)||patch.queueOrder.length!==3||new Set(patch.queueOrder).size!==3||patch.queueOrder.some(key=>!ORDER.includes(key))))throw new Error('Hãy chọn mỗi tiêu chí ưu tiên nhiệm vụ đúng một lần.');
    const current=preferences(global,raw);
    if(!current.enabled&&patch.enabled!==true&&KEYS.some(key=>Object.hasOwn(patch,key)))throw new Error('Hãy bật cài đặt nhiệm vụ riêng cho hồ sơ này trước.');
    return{...current,...patch,queueOrder:order(patch.queueOrder||current.queueOrder)};
  }
  return Object.freeze({KEYS,ORDER,order,defaults,preferences,accountPreferences,resolveAccount,resolve,update});
});
