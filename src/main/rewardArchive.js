'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const isId=value=>typeof value==='string'&&/^\d{17,22}$/.test(value);
class RewardArchive {
  constructor(file,cipher){this.file=file;this.cipher=cipher;}
  read(){try{const data=JSON.parse(fs.readFileSync(this.file,'utf8'));if(data.version!==1||!data.accounts||Array.isArray(data.accounts)||typeof data.accounts!=='object')throw Error();return data;}catch(error){if(error.code==='ENOENT')return{version:1,accounts:{}};throw Error('Không thể đọc kho lưu trữ phần thưởng. Tệp hiện có vẫn được giữ nguyên.');}}
  account(data,id){if(!isId(id))throw Error('Tài khoản không hợp lệ.');const account=data.accounts[id]||=( {rewards:[],actions:[],balances:[]} );if(!Array.isArray(account.balances))account.balances=[];return account;}
  write(data){fs.mkdirSync(path.dirname(this.file),{recursive:true});const temporary=this.file+'.'+crypto.randomUUID()+'.tmp';let fd;try{fd=fs.openSync(temporary,'wx',0o600);fs.writeFileSync(fd,JSON.stringify(data));fs.fsyncSync(fd);fs.closeSync(fd);fd=null;fs.renameSync(temporary,this.file);}finally{if(fd!=null)fs.closeSync(fd);try{fs.unlinkSync(temporary);}catch{}}}
  save(id,reward){
    if(!this.cipher?.isEncryptionAvailable())throw Error('Bộ nhớ mã hóa của hệ điều hành phải khả dụng để lưu mã phần thưởng.');
    if(!isId(reward.questId)||typeof reward.code!=='string'||!reward.code.trim()||reward.code.length>1000)throw Error('Mã phần thưởng không hợp lệ.');
    const data=this.read(),account=this.account(data,id),key=reward.questId+':'+String(reward.platform||'').slice(0,50)+':'+String(reward.tier||'').slice(0,50);
    const item={key,questId:reward.questId,name:String(reward.name||'Phần thưởng nhiệm vụ').slice(0,200),platform:String(reward.platform||'').slice(0,50),tier:String(reward.tier||'').slice(0,50),savedAt:Date.now(),claimedAt:reward.claimedAt||null,code:this.cipher.encryptString(reward.code).toString('base64')};
    const index=account.rewards.findIndex(r=>r.key===key);if(index<0)account.rewards.push(item);else account.rewards[index]=item;
    this.write(data);return key;
  }
  list(id){const data=this.read(),account=this.account(data,id);return account.rewards.map(r=>({...r,code:this.cipher.decryptString(Buffer.from(r.code,'base64')).toString()})).sort((a,b)=>b.savedAt-a.savedAt);}
  actions(id){return structuredClone(this.account(this.read(),id).actions);}
  balances(id){return structuredClone(this.account(this.read(),id).balances);}
  recordBalance(id,balance,at=Date.now()){
    if(!Number.isSafeInteger(balance)||balance<0||!Number.isSafeInteger(at)||at<0)throw Error('Bản ghi số dư không hợp lệ.');
    const data=this.read(),account=this.account(data,id),last=account.balances.at(-1);
    if(last&&last.balance===balance&&at-last.at<6*60*60*1000)return false;
    account.balances.push({balance,at});
    account.balances=account.balances.filter(item=>Number.isSafeInteger(item?.balance)&&item.balance>=0&&Number.isSafeInteger(item?.at)&&item.at>=at-90*86400000).slice(-400);
    this.write(data);return true;
  }
  start(id,kind,details){const data=this.read(),a=this.account(data,id);if(a.actions.some(x=>x.state==='pending'&&x.kind===kind))throw Error('Kết quả thao tác trước đó chưa rõ ràng. Hãy nhấn Làm mới để kiểm tra.');const action={id:crypto.randomUUID(),kind,...details,state:'pending',at:Date.now()};a.actions.push(action);const pending=a.actions.filter(x=>x.state==='pending');a.actions=[...pending,...a.actions.filter(x=>x.state!=='pending'&&x.at>Date.now()-90*86400000).slice(-Math.max(1,500-pending.length))];this.write(data);return action;}
  finish(id,actionId,state){if(!['confirmed','rejected','pending'].includes(state))throw Error('Kết quả không hợp lệ.');const data=this.read(),a=this.account(data,id),action=a.actions.find(x=>x.id===actionId);if(!action)throw Error('Không tìm thấy bản ghi thao tác.');action.state=state;this.write(data);}
}
module.exports={RewardArchive,isId};
