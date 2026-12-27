'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { ProfileMaker } = require('./profileMaker');
const { ProfileMakerStore } = require('./profileMakerStore');
const { ProfileMakerMedia } = require('./profileMakerMedia');
const { ProfileGifShare } = require('./profileGifShare');

function registerProfileMaker({ ipcMain, store, manager }) {
  const bindings = new Map();
  const watched = new WeakSet();
  let service;
  const getService = () => service ||= new ProfileMaker({ store, manager,
    persistence: new ProfileMakerStore(path.join(path.dirname(store.file), 'profile-maker.json')),
    media:new ProfileMakerMedia(path.join(path.dirname(store.file),'profile-maker-images')),
    gif:new ProfileGifShare(path.join(path.dirname(store.file),'profile-gif-tmp')) });
  const mainUrl = pathToFileURL(path.join(__dirname, '..', 'renderer', 'index.html')).href;
  function checkSender(event) {
    if (!event.sender || event.sender.isDestroyed?.() || event.sender.getURL?.().split(/[?#]/)[0] !== mainUrl ||
        (event.senderFrame && event.senderFrame !== event.sender.mainFrame)) {
      throw new Error('Hãy mở Trình tạo hồ sơ từ bên trong Nexus Utility.');
    }
  }
  function release(senderId) {
    const old = bindings.get(senderId);
    bindings.delete(senderId);
    if (old) service?.invalidate(old.id);
  }
  const safe = fn => async (...args) => {
    try { return await fn(...args); }
    catch (e) { return { ok: false, error: String(e.message || 'Trình tạo hồ sơ không thể hoàn tất thao tác này.') }; }
  };
  ipcMain.handle('profileMaker:preload',safe((event,id,type)=>{
    checkSender(event);

    return getService().preload(id,type===undefined?'all':type);
  }));
  ipcMain.handle('profileMaker:open', safe((event, id) => {
    checkSender(event);
    getService().context(id);
    release(event.sender.id);
    const session = crypto.randomUUID();
    bindings.set(event.sender.id, { id, session });
    if (!watched.has(event.sender)) {
      watched.add(event.sender);
      event.sender.once?.('destroyed', () => release(event.sender.id));
      event.sender.on?.('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
        if (isMainFrame && !isInPlace) release(event.sender.id);
      });
    }
    return { ok: true, session };
  }));
  function bindingFor(event, session) {
    checkSender(event);
    const binding = bindings.get(event.sender.id);
    if (!binding || typeof session !== 'string' || binding.session !== session) {
      throw new Error('Phiên Trình tạo hồ sơ này đã đóng. Hãy mở lại cho tài khoản hiện tại.');
    }
    return binding;
  }
  ipcMain.handle('profileMaker:close', safe((event, session) => {
    bindingFor(event, session);
    release(event.sender.id);
    return { ok: true };
  }));
  const route = (name, method) => ipcMain.handle('profileMaker:' + name, safe((event, session, ...args) => {
    const binding = bindingFor(event, session);
    return getService()[method](binding.id, ...args);
  }));
  route('load', 'refresh');
  route('colors', 'fetchColors');
  route('targets','targets');
  route('popular', 'popular');
  route('savePreset', 'savePreset');
  route('deletePreset', 'removePreset');
  route('quote', 'quote');
  route('commit', 'commit');
  route('importImage','importImage');
  route('image','image');
  route('clipboardImage','clipboardImage');
  route('cancelGif','cancelGif');
  route('copyGifLink','copyGifLink');
  ipcMain.handle('profileMaker:shareGif',safe((event,session,value,options)=>{
    const binding=bindingFor(event,session);
    return getService().shareGif(binding.id,value,progress=>{
      try{bindingFor(event,session);event.sender.send('ipc',{type:'profile-gif-progress',session,...progress});}catch{getService().cancelGif(binding.id);}
    },options);
  }));
  ipcMain.handle('profileMaker:saveGif',safe((event,session,token)=>{
    const binding=bindingFor(event,session);
    return getService().saveGif(binding.id,token,options=>{const{BrowserWindow,dialog}=require('electron');const parent=BrowserWindow.fromWebContents(event.sender);return parent?dialog.showSaveDialog(parent,options):dialog.showSaveDialog(options);});
  }));
  return { bindings, getService };
}
module.exports = { registerProfileMaker };
