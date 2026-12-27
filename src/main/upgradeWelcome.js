'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const TARGET='0.6.7',TEXT='Six Seven update, I guess 🫩';
const valid=v=>typeof v==='string'&&/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v);
const compare=(a,b)=>{const x=a.split('.').map(Number),y=b.split('.').map(Number);return x[0]-y[0]||x[1]-y[1]||x[2]-y[2];};
function readTransition(file,io=fs){
  try{
    if(io.statSync(file).size>4096)return null;
    const bytes=io.readFileSync(file),text=bytes[0]===255&&bytes[1]===254?bytes.subarray(2).toString('utf16le'):bytes.toString('utf8');
    let active=false,from=null,to=null;
    for(const line of text.split(/\r?\n/)){const section=/^\s*\[([^\]]+)\]\s*$/.exec(line);if(section){active=section[1]==='Upgrade';continue;}if(!active)continue;
      const item=/^\s*(From|To)\s*=\s*([^\s;]*)\s*$/.exec(line);if(item){if(item[1]==='From')from=item[2];else to=item[2];}}
    return valid(from)&&valid(to)&&compare(from,to)<0?{from,to}:null;
  }catch{return null;}
}
class UpgradeWelcome {
  constructor(file,{version,receiptFile,existingProfile=false,packaged=false,io=fs}={}){
    this.file=file;this.io=io;this.pending=null;
    if(!packaged||version!==TARGET)return;
    try{io.statSync(file);return;}catch(error){if(error.code!=='ENOENT')return;}

    const transition=existingProfile?readTransition(receiptFile,io):null;
    const eligible=transition?.to===TARGET;
    if(!this.save({schema:1,version:TARGET,consumed:!eligible}))return;
    if(eligible)this.pending={schema:1,version:TARGET,consumed:false,from:transition.from};
  }
  save(value){
    const temporary=this.file+'.'+process.pid+'.'+crypto.randomBytes(6).toString('hex')+'.tmp';let fd;
    try{this.io.mkdirSync(path.dirname(this.file),{recursive:true});fd=this.io.openSync(temporary,'wx',0o600);this.io.writeFileSync(fd,JSON.stringify(value)+'\n');this.io.fsyncSync(fd);this.io.closeSync(fd);fd=undefined;this.io.renameSync(temporary,this.file);return true;}
    catch{if(fd!==undefined)try{this.io.closeSync(fd);}catch{}try{this.io.unlinkSync(temporary);}catch{}return false;}
  }
  claim(){
    const pending=this.pending;if(!pending)return null;this.pending=null;
    if(!this.save({...pending,consumed:true}))return null;

    return{version:TARGET,text:TEXT,playSound:pending.from!=='0.6.6'};
  }
}
module.exports={UpgradeWelcome,readTransition,TARGET,TEXT};
