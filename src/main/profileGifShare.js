'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {renderGif}=require('./profileGif/render');
class ProfileGifShare{
 constructor(root,{render=renderGif,archive,now=Date.now}={}){Object.assign(this,{root,render,archive,now});this.active=new Map();this.results=new Map();}
 cancel(owner){this.active.get(owner)?.abort(Error('Đã hủy xuất GIF hồ sơ.'));this.results.delete(owner);}
 async generate(owner,snapshot,{onProgress=()=>{},isCurrent=()=>{},discordId}={}){
  if(this.active.size)throw Error('Một GIF hồ sơ khác đang được tạo. Vui lòng đợi hoặc hủy nó trước.');
  isCurrent();this.results.delete(owner);const controller=new AbortController();this.active.set(owner,controller);
  const timer=setTimeout(()=>controller.abort(Error('Xuất GIF hồ sơ đã quá thời gian chờ. Hồ sơ của bạn không bị thay đổi.')),300000);
  let scratch;
  try{
   await fs.mkdir(this.root,{recursive:true});scratch=await fs.mkdtemp(path.join(this.root,'export-'));
   const gif=await this.render(snapshot,scratch,{signal:controller.signal,onProgress:p=>{isCurrent();onProgress({...p,progress:(p.progress||0)*.9});}});controller.signal.throwIfAborted();isCurrent();
   const archived={storage:'local',shareUrl:null};controller.signal.throwIfAborted();isCurrent();
   const id=crypto.randomUUID();this.results.set(owner,{id,gif,archived,expiresAt:this.now()+10*60000});
   onProgress({stage:'done',progress:1});
   return{ok:true,gif:{id,dataUrl:'data:image/gif;base64,'+gif.bytes.toString('base64'),shareUrl:archived.shareUrl,width:gif.width,height:gif.height,bytes:gif.bytes.length,static:gif.static}};
  }finally{
   clearTimeout(timer);if(this.active.get(owner)===controller)this.active.delete(owner);
   if(scratch&&path.dirname(scratch)===path.resolve(this.root)&&path.basename(scratch).startsWith('export-'))await fs.rm(scratch,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
 }
 async copyLink(owner,id,{isCurrent=()=>{},writeText}={}){
  const entry=this.results.get(owner);if(!entry||entry.id!==id||entry.expiresAt<this.now())throw Error('Bản xem trước GIF này đã hết hạn. Hãy chia sẻ lại hồ sơ.');
  isCurrent();if(!entry.archived?.shareUrl)throw Error('Bu GIF bilgisayarınızda oluşturuldu. GIF Kaydet düğmesiyle dosyayı kaydedebilirsiniz.');
  await writeText(entry.archived.shareUrl);isCurrent();return{ok:true,copied:true};
 }
 async save(owner,id,{isCurrent=()=>{},saveDialog}={}){
  const entry=this.results.get(owner);if(!entry||entry.id!==id||entry.expiresAt<this.now())throw Error('Bản xem trước GIF này đã hết hạn. Hãy chia sẻ lại hồ sơ.');
  isCurrent();const choose=saveDialog||((options)=>require('electron').dialog.showSaveDialog(options));
  const result=await choose({title:'Lưu GIF hồ sơ',defaultPath:'discord-profile.gif',filters:[{name:'Ảnh GIF',extensions:['gif']}],properties:['showOverwriteConfirmation']});
  if(result.canceled||!result.filePath)return{ok:true,cancelled:true};isCurrent();
  if(this.results.get(owner)!==entry)throw Error('Bản xem trước hồ sơ này đã đóng. Hãy tạo lại GIF.');
  const target=/\.gif$/i.test(result.filePath)?result.filePath:result.filePath+'.gif';
  const temporary=target+'.'+crypto.randomUUID()+'.tmp';
  try{const file=await fs.open(temporary,'wx',0o600);try{await file.writeFile(entry.gif.bytes);await file.sync();}finally{await file.close();}isCurrent();await fs.rename(temporary,target);}finally{await fs.unlink(temporary).catch(()=>{});}
  return{ok:true,saved:true};
 }
}
module.exports={ProfileGifShare};
