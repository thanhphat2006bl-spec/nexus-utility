'use strict';
const crypto=require('node:crypto');
const {snippet}=require('./accountToolsNative');
const {isId}=require('./rewardArchive');
class AccountTools {
  constructor({profileMaker,archive,transport,now=Date.now}){
    Object.assign(this,{profileMaker,archive,now});this.sessions=new Map();this.quotes=new Map();
    this.transport=transport||((ctx,input)=>ctx.cdp.evaluate(snippet(input),{timeoutMs:20000}));
  }
  open(id){const account=this.profileMaker.store.getAccount(id);if(!account||!isId(account.discordId))throw Error('Vui lòng chọn một tài khoản Discord trước.');const session=crypto.randomUUID();this.sessions.set(session,{id,discordId:account.discordId,account,contexts:[]});return{ok:true,session,accountId:account.discordId,label:String(account.label||'Tài khoản Discord').slice(0,100),rewards:this.archive.list(account.discordId)};}
  binding(session){const b=this.sessions.get(session);if(!b||this.profileMaker.store.getAccount(b.id)!==b.account||b.account.discordId!==b.discordId)throw Error('Tài khoản đã thay đổi. Hãy mở lại bảng phần thưởng.');return b;}
  close(session){const b=this.sessions.get(session);this.sessions.delete(session);for(const [key,q] of this.quotes)if(q.session===session)this.quotes.delete(key);if(b)for(const ctx of b.contexts)this.transport(ctx,{kind:'close',session,expectedUserId:b.discordId,deadline:this.now()+3000}).catch(()=>{});return{ok:true};}
  async call(ctx,session,kind,extra={}){
    this.binding(session);this.profileMaker.check(ctx);
    const b=this.binding(session);
    if(!b.contexts.some(c=>c.cdp===ctx.cdp&&c.lifecycle===ctx.lifecycle)){
      const opened=await this.transport(ctx,{kind:'open',session,expectedUserId:ctx.discordId,deadline:this.now()+15000});
      this.binding(session);this.profileMaker.check(ctx);if(!opened?.ok)throw Error(opened?.error||'Không thể mở bảng Discord.');b.contexts.push(ctx);
    }
    const result=await this.transport(ctx,{...extra,kind,session,expectedUserId:ctx.discordId,deadline:this.now()+15000});
    this.binding(session);this.profileMaker.check(ctx);
    if(!result?.ok)throw Object.assign(Error(result?.error||'Không thể xác minh phản hồi từ Discord.'),{native:result});return result;
  }
  async refresh(session){
    const b=this.binding(session),local={rewards:this.archive.list(b.discordId),actions:this.archive.actions(b.discordId),balances:this.archive.balances(b.discordId)};
    const result=await this.profileMaker.exclusive(b.id,async ctx=>{
      const status=await this.call(ctx,session,'status');
      if(Number.isSafeInteger(status.balance)&&status.balance>=0)this.archive.recordBalance(ctx.discordId,status.balance,this.now());
      for(const action of this.archive.actions(ctx.discordId).filter(a=>a.state==='pending')){
        if((action.kind==='house'&&status.houseId===action.target)||(action.kind==='redeem'&&status.owned===true))this.archive.finish(ctx.discordId,action.id,'confirmed');
      }
      return{...status,actions:this.archive.actions(ctx.discordId),balances:this.archive.balances(ctx.discordId)};
    });
    this.binding(session);
    return{ok:true,...local,remoteAvailable:result.ok===true,...(result.ok?{status:result,actions:result.actions,balances:result.balances}:{remoteError:result.error})};
  }
  async sync(session,onlyQuestId=null){
    const b=this.binding(session);
    return this.profileMaker.exclusive(b.id,async ctx=>{
      const response=await this.call(ctx,session,'quests'),known=new Set(this.archive.list(ctx.discordId).map(r=>r.questId));
      const quests=response.quests.filter(q=>isId(q.id)&&(!onlyQuestId||q.id===onlyQuestId)&&!known.has(q.id)).slice(0,50);
      let saved=0,withoutCode=0;const warnings=[];
      for(const quest of quests){
        try{const reward=await this.call(ctx,session,'reward',{questId:quest.id});if(reward.empty){withoutCode++;continue;}this.archive.save(ctx.discordId,{...reward,questId:quest.id,name:quest.name});saved++;}
        catch(error){this.binding(session);this.profileMaker.check(ctx);if([400,403,404].includes(error.native?.status)){withoutCode++;continue;}warnings.push(error.native?.status===429?'Discord yêu cầu chờ giới hạn tốc độ; các mã còn lại sẽ được kiểm tra ở lần đồng bộ sau.':'Không thể lấy một số mã. Kho lưu trữ hiện có vẫn được giữ nguyên.');break;}
      }
      return{ok:true,rewards:this.archive.list(ctx.discordId),saved,withoutCode,warnings,remaining:Math.max(0,response.quests.filter(q=>!known.has(q.id)).length-quests.length)};
    });
  }
  async quote(session,kind,target){
    const b=this.binding(session);if(!['house','redeem'].includes(kind)||kind==='house'&&![0,1,2,3].includes(target))throw Error('Thao tác huy hiệu không hợp lệ.');
    return this.profileMaker.exclusive(b.id,async ctx=>{
      if(this.archive.actions(ctx.discordId).some(a=>a.kind===kind&&a.state==='pending'))throw Error('Hãy nhấn Làm mới để kiểm tra thao tác trước đó.');
      const state=await this.call(ctx,session,'status');
      if(kind==='house'&&state.houseId===target)throw Error('Lựa chọn HypeSquad này đã được kích hoạt.');
      if(kind==='redeem'&&(state.owned!==false||!Number.isSafeInteger(state.price)||state.price<=0||!Number.isSafeInteger(state.balance)||state.balance<state.price))throw Error(state.owned?'Tài khoản này đã sở hữu huy hiệu Orbs.':state.unavailable||'Không thể xác minh giá, quyền sở hữu hoặc số dư.');
      const id=crypto.randomUUID(),value={id,session,ctx,kind,target,price:kind==='redeem'?state.price:0,balance:state.balance,previousHouse:state.houseId,expiresAt:this.now()+120000};
      for(const [key,q]of this.quotes)if(q.session===session||q.expiresAt<this.now())this.quotes.delete(key);this.quotes.set(id,value);
      return{ok:true,quote:{id,kind,target,price:value.price,balance:value.balance,previousHouse:value.previousHouse,expiresAt:value.expiresAt,accountId:ctx.discordId,label:b.account.label||state.username}};
    });
  }
  async commit(session,quoteId){
    const b=this.binding(session),q=this.quotes.get(quoteId);this.quotes.delete(quoteId);
    if(!q||q.session!==session||q.expiresAt<this.now())throw Error('Xác nhận đã hết hạn; vui lòng xem lại lựa chọn.');
    return this.profileMaker.exclusive(b.id,async ctx=>{
      if(!this.profileMaker.sameContext(q.ctx,ctx))throw Error('Phiên Discord đã thay đổi; vui lòng xem lại thao tác.');
      const action=this.archive.start(ctx.discordId,q.kind,{target:q.target,price:q.price,skuId:q.kind==='redeem'?'1342211853484429445':null});
      let result;
      try{result=await this.call(ctx,session,q.kind,{houseId:q.target,previousHouse:q.previousHouse,price:q.price,intentId:action.id});}
      catch(error){this.archive.finish(ctx.discordId,action.id,error.native?.definitive?'rejected':'pending');throw error;}
      this.archive.finish(ctx.discordId,action.id,result.confirmed?'confirmed':'pending');
      return{ok:true,confirmed:result.confirmed===true,message:result.confirmed?(q.kind==='house'?'Đã xác nhận lựa chọn HypeSquad.':'Đã xác nhận mua huy hiệu Orbs. Bạn có thể quản lý hiển thị trong công cụ Hồ sơ.'):'Yêu cầu đã được gửi; kết quả chưa được xác minh. Hãy nhấn Làm mới để kiểm tra. Yêu cầu sẽ không bị gửi lại.'};
    });
  }
  async collectCompleted(id,questId){let session;try{session=this.open(id).session;return await this.sync(session,questId);}catch{return{ok:false};}finally{if(session)this.close(session);}}
}
module.exports={AccountTools};
