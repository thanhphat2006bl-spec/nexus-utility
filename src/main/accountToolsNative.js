'use strict';
async function nativeAccountTools(input){
  const W=(window.Vencord||window.Equicord)?.Webpack;
  const fail=error=>({ok:false,error});
  if(!W)return fail('Kết nối Discord chưa sẵn sàng.');
  const scan=predicate=>{for(const mod of Object.values(W.cache||{})){let e;try{if(mod?.loaded===false)continue;e=mod?.exports;}catch{continue;}const values=[e];if(e&&(typeof e==='object'||typeof e==='function'))for(const k of Object.keys(e))try{values.push(e[k]);}catch{}for(const v of values)try{if(predicate(v))return v;}catch{}}return null;};
  const users=scan(v=>typeof v?.getCurrentUser==='function');
  const sessions=window.__orbAccountToolsSessions||=(Object.create(null));
  const io=window.__orbProfileMakerIO||={until:0,mutation:false};
  let started=false,locked=false,writeRejected=false;
  const identity=()=>{
    if(!input.expectedUserId||users?.getCurrentUser()?.id!==input.expectedUserId)throw Error('Tài khoản Discord đã thay đổi; hãy mở lại bảng.');
    if(Date.now()>input.deadline)throw Error('Thao tác đã quá thời gian chờ.');
    if(input.kind!=='open'&&sessions[input.session]!==true)throw Error('Bảng phần thưởng này đã bị đóng.');
    const guard=window.__orbDiscordTraffic?.snapshot?.()||window.__orbDiscordTraffic;
    if(!guard?.guarded||guard.blocked||guard.until>Date.now()||io.until>Date.now())throw Error('Các yêu cầu Discord đang tạm chờ. Hãy kiểm tra trạng thái tài khoản.');
  };
  try{
    if(input.kind==='close'){delete sessions[input.session];return{ok:true};}
    identity();
    if(input.kind==='open'){sessions[input.session]=true;return{ok:true};}
    const candidates=[];scan(v=>{if(v&&['get','post','patch','del'].every(k=>typeof v[k]==='function')&&!candidates.includes(v))candidates.push(v);return false;});
    let client=null;
    const cached=window.__orbVerifiedHttp;
    if(cached?.userId===input.expectedUserId&&candidates.includes(cached.http)&&['object','positional'].includes(cached.style))client=cached;
    for(const http of candidates){if(client)break;for(const style of ['object','positional']){
      identity();let timer;
      try{const options={retries:0,timeout:2500,failImmediatelyWhenRateLimited:true,rejectWithError:true};
        const r=await Promise.race([http.get(...(style==='object'?[{url:'/users/@me',...options}]:['/users/@me',options])),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),3000);})]);
        identity();if(r?.status===200&&r.body?.id===input.expectedUserId){client={http,style,userId:input.expectedUserId};window.__orbVerifiedHttp=client;break;}
        if(r?.status===429)throw r;
      }catch(e){if(Number(e?.status)===429)throw e;}finally{clearTimeout(timer);}
    }}
    if(!client)throw Error('Không thể xác minh kết nối Discord API.');
    const request=async(method,url,body,query)=>{
      identity();
      const options={...(body?{body}:{}),...(query?{query}:{}),retries:0,timeout:10000,failImmediatelyWhenRateLimited:true,rejectWithError:true};
      let r;try{r=await client.http[method](...(client.style==='object'?[{url,...options}]:[url,options]));}catch(e){if(method!=='get'&&Number(e?.status)>=400&&Number(e?.status)<500)writeRejected=true;throw e;}
      if(method!=='get'&&r?.status>=400&&r.status<500)writeRejected=true;
      identity();if(!r||!Number.isInteger(r.status)||r.status<200||r.status>=300)throw r||Error('Không thể xác minh phản hồi từ Discord.');return r.body;
    };
    const user=await request('get','/users/@me');
    if(user?.id!==input.expectedUserId)throw Error('Discord đã trả về một tài khoản khác.');
    const house=flags=>(flags&(1<<6))?1:(flags&(1<<7))?2:(flags&(1<<8))?3:0;
    const SKU='1342211853484429445';
    const badgeState=async()=>{
      const profile=await request('get','/users/'+input.expectedUserId+'/profile',null,{with_mutual_guilds:false,with_mutual_friends:false});
      if(profile?.user?.id!==input.expectedUserId)throw Error('Không thể xác minh tài khoản huy hiệu.');
      const badges=Array.isArray(profile.badges)?profile.badges:null;
      const purchases=await request('get','/users/@me/collectibles-purchases',null,{variants_return_style:2});
      const active=p=>!p.expires_at||Date.parse(p.expires_at)>Date.now();
      const owned=Array.isArray(purchases)?purchases.filter(active).some(p=>p.sku_id===SKU||(p.items||[]).filter(active).some(i=>i.sku_id===SKU)):null;
      return{houseId:house(profile.user.public_flags||0),badges:badges?.map(b=>({id:String(b.id||b.badge_id||''),name:String(b.description||b.name||b.id||'Huy hiệu').slice(0,150)}))||[],owned};
    };
    const priceOf=sku=>{
      const candidates=[sku?.price,...Object.values(sku?.prices||{}).flatMap(p=>p?.country_prices?.prices||[])];
      const prices=candidates.filter(p=>p?.currency==='discord_orb'&&(p.currency_exponent??p.exponent??0)===0&&Number.isSafeInteger(p.amount)&&p.amount>0).map(p=>p.amount);
      return prices.length&&new Set(prices).size===1?prices[0]:null;
    };
    const shop=async()=>{
      const badges=await badgeState(),wallet=await request('get','/users/@me/virtual-currency/balance');
      let listing=null,unavailable=null;
      try{listing=await request('get','/store/published-listings/skus/'+SKU);}catch(e){identity();unavailable='Không thể đọc giá huy hiệu; vui lòng kiểm tra trong cửa hàng Discord.';}
      const sku=listing?.sku,price=sku?.id===SKU&&(sku.flags&4)&&!sku.deleted&&!sku.restricted?priceOf(sku):null;
      return{...badges,balance:Number.isSafeInteger(wallet?.balance)&&wallet.balance>=0?wallet.balance:null,price,skuId:SKU,name:'Huy hiệu Orbs',unavailable:unavailable||(!price?'Không thể xác minh giá Orbs hiện tại.':null)};
    };
    if(input.kind==='status')return{ok:true,...await shop(),userId:user.id,username:String(user.global_name||user.username||'Tài khoản').slice(0,100)};
    if(input.kind==='quests'){
      const body=await request('get','/quests/@me'),quests=Array.isArray(body)?body:body?.quests;
      if(!Array.isArray(quests))throw Error('Không thể đọc danh sách nhiệm vụ.');
      return{ok:true,quests:quests.filter(q=>(q.user_status?.completed_at||q.userStatus?.completedAt)).slice(0,200).map(q=>({id:q.id,name:String(q.config?.messages?.quest_name||q.config?.application?.name||'Phần thưởng nhiệm vụ').slice(0,200)}))};
    }
    if(input.kind==='reward'){
      if(!/^\d{17,22}$/.test(input.questId))throw Error('Nhiệm vụ không hợp lệ.');
      const data=await request('get','/quests/'+input.questId+'/reward-code');
      if(data?.user_id&&data.user_id!==input.expectedUserId)throw Error('Mã này thuộc về một tài khoản khác.');
      if(data?.quest_id&&data.quest_id!==input.questId)throw Error('Mã này thuộc về một nhiệm vụ khác.');
      if(typeof data?.code!=='string'||!data.code.trim()||data.code.length>1000)return{ok:true,empty:true};
      return{ok:true,code:data.code,platform:data.platform,tier:data.tier,claimedAt:data.claimed_at};
    }
    if(!['house','redeem'].includes(input.kind))throw Error('Thao tác không xác định.');
    if(io.mutation)throw Error('Một thao tác hồ sơ khác đang diễn ra.');io.mutation=true;locked=true;
    if(input.kind==='house'){
      if(![0,1,2,3].includes(input.houseId))throw Error('Nhà HypeSquad không hợp lệ.');
      const before=await badgeState();if(before.houseId!==input.previousHouse)throw Error('Trạng thái HypeSquad đã thay đổi; vui lòng xem lại.');
      identity();started=true;
      await request(input.houseId?'post':'del','/hypesquad/online',input.houseId?{house_id:input.houseId}:null);
      const after=await request('get','/users/@me');if(after?.id!==input.expectedUserId)throw Error('Tài khoản đã thay đổi.');
      return{ok:true,confirmed:house(after.public_flags||0)===input.houseId,houseId:house(after.public_flags||0)};
    }
    const state=await shop();
    if(state.owned!==false)throw Error(state.owned?'Tài khoản này đã sở hữu huy hiệu Orbs.':'Không thể xác minh quyền sở hữu huy hiệu.');
    if(!Number.isSafeInteger(input.price)||state.price!==input.price||state.balance===null||state.balance<state.price)throw Error('Giá hoặc số dư đã thay đổi. Vui lòng xem lại giao dịch mua.');
    if(!/^[a-f0-9-]{36}$/.test(input.intentId))throw Error('Bản ghi giao dịch mua không hợp lệ.');
    identity();started=true;
    const entitlements=await request('post','/virtual-currency/skus/'+SKU+'/redeem',{checkout_session_id:input.intentId});
    const confirmed=Array.isArray(entitlements)&&entitlements.some(e=>e.sku_id===SKU&&e.user_id===input.expectedUserId&&!e.deleted);
    return{ok:true,confirmed,owned:confirmed,entitlementsConfirmed:confirmed};
  }catch(error){
    const status=Number(error?.status)||null;
    if(status===429){const seconds=Number(error?.body?.retry_after)||60;io.until=Date.now()+Math.max(1000,Math.min(seconds*1000,86400000));}
    const code=Number(error?.body?.code);
    const message=status===429?'Discord yêu cầu chờ giới hạn tốc độ. Vui lòng đợi trước khi làm mới.':code===590001?'Số dư Orbs không đủ.':code===590010?'Vật phẩm này cần thanh toán bằng tiền thật; vui lòng dùng cửa hàng Discord.':/captcha/i.test(JSON.stringify(error?.body||{}))?'Discord yêu cầu xác minh (captcha); hãy hoàn thành trong ứng dụng Discord.':String(error?.body?.message||error?.message||'Discord không thể xác minh thao tác.').slice(0,250);
    return{ok:false,error:message,status,retryAt:io.until,definitive:!started||writeRejected,unknown:started&&!writeRejected};
  }finally{if(locked)io.mutation=false;}
}
function snippet(input){return '('+nativeAccountTools.toString()+')('+JSON.stringify(input)+')';}
module.exports={nativeAccountTools,snippet};
