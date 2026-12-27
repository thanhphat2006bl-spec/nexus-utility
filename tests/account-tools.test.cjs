const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {RewardArchive}=require('../src/main/rewardArchive'),{AccountTools}=require('../src/main/accountTools'),{nativeAccountTools,snippet}=require('../src/main/accountToolsNative');
const ID='123456789012345678',OTHER='223456789012345678',QUEST='323456789012345678',SKU='1342211853484429445';
function archiveFixture(){const directory=fs.mkdtempSync(path.join(os.tmpdir(),'orb-rewards-'));const cipher={isEncryptionAvailable:()=>true,encryptString:value=>Buffer.from(value).map(b=>b^137),decryptString:value=>Buffer.from(value).map(b=>b^137)};const archive=new RewardArchive(path.join(directory,'rewards.json'),cipher);return{archive,cipher,clean:()=>fs.rmSync(directory,{recursive:true,force:true})};}
test('reward codes survive restart encrypted and remain separated by Discord identity',()=>{
 const f=archiveFixture();try{f.archive.save(ID,{questId:QUEST,code:'PRIVATE-GIFT-987',name:'Oyun'});assert.ok(!fs.readFileSync(f.archive.file,'utf8').includes('PRIVATE-GIFT'));const reloaded=new RewardArchive(f.archive.file,f.cipher);assert.equal(reloaded.list(ID)[0].code,'PRIVATE-GIFT-987');assert.equal(reloaded.list(OTHER).length,0);reloaded.save(ID,{questId:QUEST,code:'UPDATED'});assert.equal(reloaded.list(ID).length,1);assert.throws(()=>reloaded.save('__proto__',{questId:QUEST,code:'bad'}));}finally{f.clean();}
});
test('unavailable encryption and damaged storage never replace the existing archive',()=>{
 const f=archiveFixture();try{f.cipher.isEncryptionAvailable=()=>false;assert.throws(()=>f.archive.save(ID,{questId:QUEST,code:'secret'}));assert.equal(fs.existsSync(f.archive.file),false);f.cipher.isEncryptionAvailable=()=>true;fs.writeFileSync(f.archive.file,'damaged');assert.throws(()=>f.archive.save(ID,{questId:QUEST,code:'secret'}));assert.equal(fs.readFileSync(f.archive.file,'utf8'),'damaged');}finally{f.clean();}
});
test('failed archive replacement preserves the previous saved reward',()=>{
 const f=archiveFixture(),rename=fs.renameSync;try{f.archive.save(ID,{questId:QUEST,code:'ORIGINAL'});fs.renameSync=()=>{throw Error('disk failure');};assert.throws(()=>f.archive.save(ID,{questId:QUEST,code:'CHANGED'}));assert.equal(f.archive.list(ID)[0].code,'ORIGINAL');assert.deepEqual(fs.readdirSync(path.dirname(f.archive.file)),['rewards.json']);}finally{fs.renameSync=rename;f.clean();}
});
test('observed Orbs balances persist per account and repeated unchanged reads are downsampled',()=>{
 const f=archiveFixture();try{assert.equal(f.archive.recordBalance(ID,500,100),true);assert.equal(f.archive.recordBalance(ID,500,100+5*60*60*1000),false);assert.equal(f.archive.recordBalance(ID,450,100+5*60*60*1000),true);assert.deepEqual(f.archive.balances(ID),[{balance:500,at:100},{balance:450,at:100+5*60*60*1000}]);assert.deepEqual(new RewardArchive(f.archive.file,f.cipher).balances(ID),f.archive.balances(ID));assert.deepEqual(f.archive.balances(OTHER),[]);assert.throws(()=>f.archive.recordBalance(ID,-1,200));}finally{f.clean();}
});
function serviceFixture(){const f=archiveFixture();let now=100;const account={discordId:ID,label:'Test hesabı'},ctx={id:'a',account,discordId:ID,cdp:{connected:true},lifecycle:1};const writes=[];let status={ok:true,owned:false,price:120,balance:500,houseId:0,badges:[]},failure=false;
 const profileMaker={store:{getAccount:id=>id==='a'?account:null},context:()=>ctx,check:c=>{if(c.lifecycle!==ctx.lifecycle)throw Error('changed');},sameContext:(a,b)=>a.cdp===b.cdp&&a.lifecycle===b.lifecycle,exclusive:async(id,fn)=>{try{return await fn({...ctx});}catch(e){return{ok:false,error:e.message};}}};
 const transport=async(c,input)=>{if(input.kind==='status')return{...status};if(input.kind==='quests')return{ok:true,quests:[{id:QUEST,name:'Reward'}]};if(input.kind==='reward')return{ok:true,code:'GIFT'};if(['house','redeem'].includes(input.kind)){writes.push(input);if(failure)throw Error('timeout');return{ok:true,confirmed:true};}return{ok:true};};
 const service=new AccountTools({profileMaker,archive:f.archive,transport,now:()=>now});const session=service.open('a').session;return{...f,service,session,writes,status,ctx,advance:()=>now+=120001,fail:()=>failure=true};}
test('badge purchase requires an unexpired account-bound one-use quote',async()=>{
 const f=serviceFixture();try{await assert.rejects(()=>f.service.commit(f.session,'invented'));const q=await f.service.quote(f.session,'redeem');assert.equal(q.quote.price,120);assert.equal(f.writes.length,0);const result=await f.service.commit(f.session,q.quote.id);assert.equal(result.confirmed,true);assert.equal(f.writes.length,1);await assert.rejects(()=>f.service.commit(f.session,q.quote.id));assert.equal(f.archive.actions(ID)[0].state,'confirmed');const expired=await f.service.quote(f.session,'redeem');f.advance();await assert.rejects(()=>f.service.commit(f.session,expired.quote.id));}finally{f.clean();}
});
test('manual balance refresh records observed wallet values without estimating earnings',async()=>{
 const f=serviceFixture();try{let result=await f.service.refresh(f.session);assert.deepEqual(result.balances,[{balance:500,at:100}]);f.status.balance=460;f.advance();result=await f.service.refresh(f.session);assert.deepEqual(result.balances,[{balance:500,at:100},{balance:460,at:120101}]);assert.equal(f.archive.balances(ID).at(-1).balance,460);}finally{f.clean();}
});
test('uncertain purchase persists across restart and cannot be sent again',async()=>{
 const f=serviceFixture();try{const q=await f.service.quote(f.session,'redeem');f.fail();assert.equal((await f.service.commit(f.session,q.quote.id)).ok,false);assert.equal(f.archive.actions(ID)[0].state,'pending');assert.equal((await f.service.quote(f.session,'redeem')).ok,false);assert.equal(f.writes.length,1);const reloaded=new RewardArchive(f.archive.file,f.cipher);assert.equal(reloaded.actions(ID)[0].state,'pending');f.status.owned=true;await f.service.refresh(f.session);assert.equal(reloaded.actions(ID)[0].state,'confirmed');}finally{f.clean();}
});
test('gift synchronization deduplicates codes and closed sessions reject work',async()=>{
 const f=serviceFixture();try{assert.equal((await f.service.sync(f.session)).saved,1);assert.equal((await f.service.sync(f.session)).saved,0);assert.equal(f.archive.list(ID).length,1);f.service.close(f.session);await assert.rejects(()=>f.service.sync(f.session));assert.equal(f.writes.length,0);}finally{f.clean();}
});
test('unknown price, low balance, ownership and changed client prevent quotes or commits',async()=>{
 const f=serviceFixture();try{for(const patch of [{price:null},{price:120,balance:10},{balance:500,owned:true}]){Object.assign(f.status,patch);assert.equal((await f.service.quote(f.session,'redeem')).ok,false);}Object.assign(f.status,{owned:false,price:120,balance:500});const q=await f.service.quote(f.session,'redeem');f.ctx.lifecycle++;assert.equal((await f.service.commit(f.session,q.quote.id)).ok,false);assert.equal(f.writes.length,0);}finally{f.clean();}
});
async function nativeFixture(options={},kind='redeem'){
 let user={id:ID,username:'Fixture',public_flags:0};const writes=[];
 const http={get:async({url})=>{if(options.expire)options.input.deadline=0;let body=url==='/users/@me'?user:url.endsWith('/profile')?{user,badges:[]}:url.includes('collectibles-purchases')?(options.owned?[{sku_id:SKU}]:[]):url.includes('balance')?{balance:500}:url.includes('published-listings')?{sku:{id:SKU,flags:4,price:{amount:options.price===undefined?120:options.price,currency:options.currency||'discord_orb',currency_exponent:0}}}:{};if(options.wrongUser&&url==='/users/@me')body={id:OTHER};return{status:200,body};},post:async args=>{writes.push(args);if(options.timeout)throw Error('timeout');if(options.reject)throw{status:429,body:{retry_after:75}};if(args.url==='/hypesquad/online'){user={...user,public_flags:1<<6};return{status:204};}return{status:201,body:[{sku_id:SKU,user_id:ID}]};},patch:async()=>{},del:async args=>{writes.push(args);return{status:204};}};
 if(options.positional)for(const key of ['get','post','patch','del']){const original=http[key];http[key]=async(...args)=>{if(typeof args[0]!=='string')throw Error('positional only');return original({url:args[0],...args[1]});};}
 const previous=global.window;global.window={Vencord:{Webpack:{cache:{one:{exports:{http,users:{getCurrentUser:()=>user}}}}}},__orbAccountToolsSessions:{fixture:true},__orbDiscordTraffic:{guarded:true,blocked:!!options.blocked}};
 const input={kind,session:'fixture',expectedUserId:ID,price:120,houseId:1,previousHouse:0,intentId:'12345678-1234-1234-1234-123456789012',deadline:Date.now()+15000};options.input=input;
 try{return{result:await nativeAccountTools(input),writes};}finally{global.window=previous;}
}
test('native Orbs price uses live listing and purchase sends exactly one mutation',async()=>{
 const {result,writes}=await nativeFixture();assert.equal(result.confirmed,true);assert.equal(writes.length,1);assert.equal(writes[0].retries,0);assert.equal(writes[0].body.checkout_session_id,'12345678-1234-1234-1234-123456789012');
 for(const options of [{wrongUser:true},{blocked:true},{expire:true},{price:121},{currency:'usd'},{owned:true}]){const test=await nativeFixture(options);assert.equal(test.result.ok,false,JSON.stringify(options));assert.equal(test.writes.length,0);}
});
test('native uncertain writes remain unknown while server rate limits are definitive',async()=>{
 const uncertain=await nativeFixture({timeout:true});assert.equal(uncertain.result.unknown,true);assert.equal(uncertain.writes.length,1);const limited=await nativeFixture({reject:true});assert.equal(limited.result.definitive,true);assert.ok(limited.result.retryAt>Date.now()+70000);assert.equal(limited.writes.length,1);
});
test('HypeSquad reads back flags and generated native snippet compiles',async()=>{
 const {result,writes}=await nativeFixture({},'house');assert.equal(result.confirmed,true);assert.equal(writes.length,1);assert.equal(writes[0].body.house_id,1);assert.doesNotThrow(()=>new Function('return '+snippet({kind:'status',expectedUserId:ID})));
});

test('native tools support positional HTTP clients without replaying a write',async()=>{const {result,writes}=await nativeFixture({positional:true});assert.equal(result.confirmed,true);assert.equal(writes.length,1);});
