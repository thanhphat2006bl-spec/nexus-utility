'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {Worker}=require('node:worker_threads');

const LIMIT=10*1024*1024, INPUT_LIMIT=128*1024*1024, PIXELS=100000000, HASH=/^[a-f0-9]{64}$/, ID=/^\d{17,22}$/;

function inspect(bytes){
  if(!Buffer.isBuffer(bytes)||!bytes.length)throw Error('Hãy chọn ảnh PNG, JPG hoặc GIF hợp lệ.');
  if(bytes.length>INPUT_LIMIT)throw Error('Không thể tự động chuẩn bị ảnh này.');
  let width,height,mime,frames=1;
  if(bytes.length>24&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.toString('ascii',12,16)==='IHDR'){
    width=bytes.readUInt32BE(16);height=bytes.readUInt32BE(20);mime='image/png';
    for(let p=8;p+12<=bytes.length;){const size=bytes.readUInt32BE(p),type=bytes.toString('ascii',p+4,p+8);if(size>bytes.length-p-12)throw Error('Tệp PNG này bị hỏng.');if(type==='acTL')throw Error('Hãy dùng định dạng GIF cho ảnh động.');p+=size+12;if(type==='IEND')break;}
  }else if(bytes.length>14&&/^GIF8[79]a$/.test(bytes.toString('ascii',0,6))){
    width=bytes.readUInt16LE(6);height=bytes.readUInt16LE(8);mime='image/gif';
    if(!width||!height||!Number.isSafeInteger(width*height)||width*height>PIXELS)throw Error('Không thể tự động chuẩn bị ảnh này.');
    const {GifReader}=require('./vendor/omggif.cjs');
    const gif=new GifReader(bytes);frames=gif.numFrames();
    if(frames<1||frames>10000)throw Error('Không thể tự động chuẩn bị ảnh động này.');
    for(let i=0;i<frames;i++){const f=gif.frameInfo(i);if(f.x+f.width>width||f.y+f.height>height||f.disposal>3)throw Error('Tệp GIF này chứa dữ liệu khung hình không được hỗ trợ.');}
  }else if(bytes[0]===255&&bytes[1]===216){
    let i=2;while(i+4<bytes.length){if(bytes[i++]!==255)throw Error('Tệp JPG này bị hỏng.');while(bytes[i]===255)i++;const marker=bytes[i++];
      if(marker===0xd9||marker===0xda)break;const size=bytes.readUInt16BE(i);if(size<2||i+size>bytes.length)break;
      if([0xc0,0xc1,0xc2].includes(marker)&&size>=8){height=bytes.readUInt16BE(i+3);width=bytes.readUInt16BE(i+5);break;}i+=size;
    }mime='image/jpeg';
  }
  if(!width||!height||!Number.isSafeInteger(width*height))throw Error('Hãy chọn ảnh PNG, JPG hoặc GIF hợp lệ.');
  if(width*height>PIXELS)throw Error('Không thể tự động chuẩn bị ảnh này.');
  return {width,height,mime,animated:mime==='image/gif'&&frames>1,frames};
}
function dataBytes(value){
  if(typeof value!=='string'||value.length>Math.ceil(INPUT_LIMIT*4/3)+100)throw Error('Không thể tự động chuẩn bị ảnh này.');
  const m=/^data:(image\/(?:png|jpeg|gif));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if(!m)throw Error('Hãy chọn ảnh PNG, JPG hoặc GIF.');
  const bytes=Buffer.from(m[2],'base64');if(bytes.toString('base64')!==m[2])throw Error('Dữ liệu ảnh không hợp lệ.');
  const info=inspect(bytes);if(info.mime!==m[1])throw Error('Loại ảnh không khớp với nội dung tệp.');return {bytes,info};
}
function cropRect(info,kind,value){
  if(!['avatar','banner'].includes(kind)||!value||!['x','y','width','height'].every(k=>Number.isFinite(value[k])))throw Error('Hãy chọn vùng cắt ảnh hợp lệ.');
  const r=Object.fromEntries(['x','y','width','height'].map(k=>[k,value[k]]));
  const aspect=kind==='banner'?17/6:1;
  if(r.x<0||r.y<0||r.width<=0||r.height<=0||r.x+r.width>info.width+1e-5||r.y+r.height>info.height+1e-5||Math.abs(r.width/r.height-aspect)>aspect/100)throw Error('Vùng cắt nằm ngoài ảnh. Hãy điều chỉnh và thử lại.');
  return r;
}
const uri=(bytes,mime)=>`data:${mime};base64,${bytes.toString('base64')}`;
class ProfileMakerMedia{
  constructor(root,{nativeImage,processGif}={}){this.root=root;this.nativeImage=nativeImage;this.processGif=processGif;}
  file(account,asset){if(!ID.test(account)||!HASH.test(asset))throw Error('Ảnh hồ sơ đã lưu không hợp lệ.');return path.join(this.root,account,asset+'.image');}
  read(account,asset){const file=this.file(account,asset);if(!fs.existsSync(file))throw Error('Ảnh của mẫu này không có trên máy tính. Hãy tải lên lại.');const s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.size>=LIMIT)throw Error('Ảnh hồ sơ đã lưu không hợp lệ.');const bytes=fs.readFileSync(file);if(crypto.createHash('sha256').update(bytes).digest('hex')!==asset)throw Error('Ảnh hồ sơ đã lưu bị thay đổi. Hãy tải lên lại.');return{bytes,info:inspect(bytes)};}
  preview(account,asset){const {bytes,info}=this.read(account,asset);return{assetId:asset,...info,dataUrl:uri(bytes,info.mime)};}
  validate(account,chosen){for(const kind of ['avatar','banner']){const ref=chosen.images?.[kind];if(ref){const {info}=this.read(account,ref);if(kind==='banner'&&(info.width<680||info.height<240))throw Error('Ảnh biểu ngữ đã lưu quá nhỏ.');}}}
  payload(account,chosen){return Object.fromEntries(Object.entries(chosen.images||{}).map(([k,ref])=>[k,ref===null?null:this.preview(account,ref).dataUrl]));}
  async import(account,{kind,dataUrl,crop,sourceSize}={}){
    if(!ID.test(account))throw Error('Vui lòng chọn tài khoản trước.');
    const {bytes,info}=dataBytes(dataUrl);let output;
    if(info.mime==='image/gif'){
      const rect=cropRect(info,kind,crop);if(sourceSize!==undefined&&(!sourceSize||sourceSize.width!==info.width||sourceSize.height!==info.height))throw Error('Ảnh đã thay đổi trong lúc chuẩn bị. Hãy chọn lại.');
      if(rect.x===0&&rect.y===0&&rect.width===info.width&&rect.height===info.height&&bytes.length<LIMIT&&info.width===(kind==='banner'?1020:512)&&info.height===(kind==='banner'?360:512))output=bytes;
      else output=this.processGif?await this.processGif(bytes,rect,kind):await new Promise((resolve,reject)=>{
        const w=new Worker(path.join(__dirname,'profileMakerGifWorker.js'),{workerData:{bytes,rect,kind}});
        let done=false;const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);w.terminate();error?reject(error):resolve(Buffer.from(value));};
        const timer=setTimeout(()=>finish(Error('Không thể tự động chuẩn bị ảnh động này.')),45000);
        w.once('message',r=>r.error?finish(Error(r.error)):finish(null,r.bytes));w.once('error',e=>finish(e));w.once('exit',code=>{if(!done)finish(Error('Không thể cắt ảnh GIF ('+code+').'));});
      });
    }else{
      const native=this.nativeImage||require('electron').nativeImage,image=native.createFromBuffer(bytes);
      if(image.isEmpty())throw Error('Không thể mở ảnh này.');

      const size=image.getSize();if(sourceSize!==undefined&&(!sourceSize||sourceSize.width!==size.width||sourceSize.height!==size.height))throw Error('Ảnh đã thay đổi trong lúc chuẩn bị. Hãy chọn lại.');
      const rect=cropRect(size,kind,crop),x=Math.floor(rect.x),y=Math.floor(rect.y);
      const integral={x,y,width:Math.max(1,Math.min(size.width-x,Math.ceil(rect.x+rect.width)-x)),height:Math.max(1,Math.min(size.height-y,Math.ceil(rect.y+rect.height)-y))};
      output=image.crop(integral).resize({width:kind==='banner'?1020:512,height:kind==='banner'?360:512,quality:'best'}).toPNG();
    }
    const finalInfo=inspect(output);if(output.length>=LIMIT)throw Error('Không thể tự động chuẩn bị ảnh này.');if(info.animated&&!finalInfo.animated)throw Error('Không thể giữ lại hiệu ứng động của GIF.');
    const assetId=crypto.createHash('sha256').update(output).digest('hex'),file=this.file(account,assetId);fs.mkdirSync(path.dirname(file),{recursive:true});
    if(!fs.existsSync(file)){const temp=file+'.'+crypto.randomUUID()+'.tmp';let fd;try{fd=fs.openSync(temp,'wx',0o600);fs.writeFileSync(fd,output);fs.fsyncSync(fd);fs.closeSync(fd);fd=null;fs.renameSync(temp,file);}finally{if(fd!=null)fs.closeSync(fd);if(fs.existsSync(temp))fs.unlinkSync(temp);}}
    return this.preview(account,assetId);
  }
}
module.exports={ProfileMakerMedia,inspect,dataBytes,cropRect,LIMIT,INPUT_LIMIT};
