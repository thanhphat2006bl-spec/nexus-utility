'use strict';
const path=require('node:path'),{pathToFileURL}=require('node:url');
const {AccountTools}=require('./accountTools'),{RewardArchive}=require('./rewardArchive');
function registerAccountTools({ipcMain,store,manager,profileMaker}){
  const {safeStorage,clipboard}=require('electron');
  const service=new AccountTools({profileMaker,archive:new RewardArchive(path.join(path.dirname(store.file),'reward-archive.json'),safeStorage)});
  const bindings=new Map(),watched=new WeakSet(),url=pathToFileURL(path.join(__dirname,'../renderer/index.html')).href;
  function sender(e){if(!e.sender||e.sender.isDestroyed?.()||e.sender.getURL?.().split(/[?#]/)[0]!==url||(e.senderFrame&&e.senderFrame!==e.sender.mainFrame))throw Error('Hãy mở bảng phần thưởng từ bên trong Nexus Utility.');}
  function close(senderId){const session=bindings.get(senderId);bindings.delete(senderId);if(session)service.close(session);}
  function binding(e,session){sender(e);if(bindings.get(e.sender.id)!==session)throw Error('Bảng phần thưởng đã bị đóng.');return service.binding(session);}
  const safe=fn=>async(...args)=>{try{return await fn(...args);}catch(e){return{ok:false,error:e.message||'Không thể hoàn thành thao tác.'};}};
  ipcMain.handle('accountTools:open',safe((e,id)=>{sender(e);close(e.sender.id);const opened=service.open(id);bindings.set(e.sender.id,opened.session);if(!watched.has(e.sender)){watched.add(e.sender);e.sender.once('destroyed',()=>close(e.sender.id));e.sender.on('did-start-navigation',(_e,_u,_place,main)=>{if(main)close(e.sender.id);});}return opened;}));
  for(const name of ['refresh','sync','quote','commit'])ipcMain.handle('accountTools:'+name,safe((e,session,...args)=>{binding(e,session);return service[name](session,...args);}));
  ipcMain.handle('accountTools:close',safe((e,session)=>{binding(e,session);close(e.sender.id);return{ok:true};}));
  ipcMain.handle('accountTools:copy',safe((e,session,key)=>{const b=binding(e,session),reward=service.archive.list(b.discordId).find(r=>r.key===key);if(!reward)throw Error('Không tìm thấy mã trong kho lưu trữ.');clipboard.writeText(reward.code);return{ok:true};}));
  const original=manager.emit;
  manager.emit=function(type,payload){const result=original.call(this,type,payload);if(type==='quests:finished'&&payload?.id&&!payload.manualClaim)setTimeout(()=>service.collectCompleted(payload.id,payload.questId),0);return result;};
  return service;
}
module.exports={registerAccountTools};
