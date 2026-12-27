const test=require('node:test'),assert=require('node:assert/strict');
const {runVerifiedQuest,progressValue}=require('../src/main/verifiedQuestRunner');
const {nativeQuestRequest}=require('../src/main/nativeQuestRequest');
const {installNativeQuestController}=require('../src/main/nativeQuestController');

function clock(){let time=0;return{now:()=>time,wait:async ms=>{time+=ms;}};}
test('one recorded second is one second, never a percentage',()=>{
  assert.equal(progressValue(1),1);assert.equal(progressValue({PLAY_ACTIVITY:{value:12}},'PLAY_ACTIVITY'),12);
  assert.equal(progressValue('900'),null);assert.equal(progressValue({unknown:10},'PLAY_ACTIVITY'),null);
});
test('elapsed wall time never fabricates progress or completion',async()=>{
  const c=clock(),events=[];
  const result=await runVerifiedQuest({target:10,...c,stallMs:6000,intervalMs:2000,read:async()=>({ok:true,progress:0}),step:async()=>({ok:true}),onProgress:p=>events.push(p)});
  assert.equal(result.reason,'stalled');assert.equal(result.completed,false);assert.ok(events.every(p=>p.progressPct===0&&!p.completed));
});
test('recorded target sends one terminal request but waits for explicit completion',async()=>{
  const c=clock(),steps=[],events=[];
  const result=await runVerifiedQuest({target:10,...c,stallMs:6000,read:async()=>({ok:true,progress:10}),step:async tick=>{steps.push(tick);return{ok:true};},onProgress:p=>events.push(p)});
  assert.equal(result.reason,'stalled');assert.equal(steps.length,1);assert.equal(steps[0].terminal,true);assert.ok(events.every(p=>p.progressPct<100));
});
test('server completion is the only path to 100 percent',async()=>{
  const c=clock(),events=[];let reads=0;
  const result=await runVerifiedQuest({target:10,...c,read:async()=>({ok:true,progress:++reads*2,completed:reads===3}),step:async()=>({ok:true}),onProgress:p=>events.push(p)});
  assert.equal(result.completed,true);assert.equal(events.at(-1).progressPct,100);assert.ok(events.slice(0,-1).every(p=>p.progressPct<100));
});
test('skip, pause and account changes stop requests at await boundaries',async()=>{
  for(const reason of ['skipped','paused']){
    let writes=0;const result=await runVerifiedQuest({target:10,stopReason:()=>reason,read:async()=>({ok:true}),step:async()=>{writes++;}});
    assert.equal(result.reason,reason);assert.equal(writes,0);
  }
  let current=true,writes=0;
  const result=await runVerifiedQuest({target:10,current:()=>current,read:async()=>{current=false;return{ok:true,progress:2};},step:async()=>{writes++;}});
  assert.equal(result.reason,'changed');assert.equal(writes,0);
});
test('uncertain mutation is not replayed and read failures have a bounded retry',async()=>{
  const c=clock();let writes=0,reads=0;
  const result=await runVerifiedQuest({target:10,...c,read:async()=>({ok:true,progress:0}),step:async()=>{writes++;throw Error('timeout');}});
  assert.equal(result.reason,'request-unconfirmed');assert.equal(writes,1);
  const failure=await runVerifiedQuest({target:10,...c,read:async()=>{reads++;throw Error('offline');},step:async()=>({ok:true})});
  assert.equal(failure.reason,'connection-error');assert.equal(reads,3);
});

function environment(style='object'){
  const id='123456789012345678',posts=[],gets=[];let current=id;
  const quest={userStatus:{enrolledAt:1,progress:{PLAY_ACTIVITY:{value:5}}}};
  const http={get:async arg=>{gets.push(arg);if((typeof arg==='string')!==(style==='positional'))throw Error('wrong shape');return{status:200,body:{id}};},
    post:async(...args)=>{posts.push(args);return{status:200,body:{progress:{PLAY_ACTIVITY:{value:15}},completed_at:'confirmed'}};},put(){},patch(){}};
  const fake={get:async()=>({status:200,body:'<html>not the API</html>'}),post(){throw Error('Wrong client');},put(){},patch(){}};
  return{id,posts,gets,quest,setUser:v=>{current=v;},env:{win:{__orbDiscordTraffic:{guarded:true},webpackChunkdiscord_app:[],Vencord:{Webpack:{Common:{RestAPI:fake}}}},
    userId:id,getUserId:()=>current,store:{getQuest:()=>quest},cache:{a:{exports:fake},b:{exports:{http}}},webpack:{findStore:()=>({getVoiceStateForUser:()=>({channelId:'voice'})})}}};
}
for(const style of ['object','positional'])test('native client validates response shape and '+style+' calls',async()=>{
  const f=environment(style);
  const response=await nativeQuestRequest({id:'quest',type:'PLAY_ACTIVITY',operation:'activity',expectedUserId:f.id},f.env);
  assert.equal(response.completed,true);assert.equal(response.progress,15);assert.equal(f.posts.length,1);
  const payload=style==='object'?f.posts[0][0].body:f.posts[0][1].body;assert.equal(payload.stream_key,'call:voice:1');
  const reread=await nativeQuestRequest({id:'quest',type:'PLAY_ACTIVITY',operation:'read',expectedUserId:f.id},f.env);
  assert.equal(reread.completed,true);assert.equal(f.posts.length,1);
});
test('native API never writes for another identity, a cooldown or an absent voice channel',async()=>{
  for(const reason of ['identity-changed','cooldown','voice-required']){
    const f=environment();if(reason==='identity-changed')f.setUser('other');
    if(reason==='cooldown')f.env.win.__orbDiscordTraffic.blocked=true;
    if(reason==='voice-required')f.env.webpack.findStore=()=>null;
    const result=await nativeQuestRequest({id:'quest',type:'PLAY_ACTIVITY',operation:'activity',expectedUserId:f.id},f.env);
    assert.equal(result.reason,reason);assert.equal(f.posts.length,0);
  }
});
test('claim requires completed server state, not a full local timer',async()=>{
  const f=environment();f.quest.userStatus.progress.PLAY_ACTIVITY.value=1000;
  const response=await nativeQuestRequest({id:'quest',type:'PLAY_ACTIVITY',operation:'claim',expectedUserId:f.id},f.env);
  assert.equal(response.reason,'not-completed');assert.equal(f.posts.length,0);
});

test('cancellation during HTTP probing prevents a late mutation',async()=>{
  const f=environment();f.env.win.__orbNativeRuns={token:{active:true}};
  const client=f.env.cache.b.exports.http;
  client.get=async()=>{f.env.win.__orbNativeRuns.token.active=false;return{status:200,body:{id:f.id}};};
  const response=await nativeQuestRequest({id:'quest',type:'PLAY_ACTIVITY',operation:'activity',expectedUserId:f.id,runToken:'token'},f.env);
  assert.equal(response.reason,'cancelled');assert.equal(f.posts.length,0);
});
test('an expired injected request cannot write after its caller timed out',async()=>{
  const f=environment();
  const response=await nativeQuestRequest({id:'quest',type:'PLAY_ACTIVITY',operation:'activity',expectedUserId:f.id,deadline:Date.now()-1},f.env);
  assert.equal(response.reason,'request-expired');assert.equal(f.posts.length,0);
});
test('stream metadata is restored when its renderer run is cancelled',async()=>{
  const vm=require('node:vm'),S=require('../src/main/quests'),f=environment();
  const previous=()=>({id:'original'}),streaming={getStreamerActiveStreamMetadata:previous};
  f.env.webpack.findStore=name=>name==='ApplicationStreamingStore'?streaming:null;
  vm.runInNewContext(S.nativeRunStateSnippet('stream',true),{window:f.env.win});
  const result=await nativeQuestRequest({id:'quest',type:'STREAM_ON_DESKTOP',operation:'setup-stream',expectedUserId:f.id,runToken:'stream',payload:{application_id:'fixture-game',pid:123}},f.env);
  assert.equal(result.ok,true);assert.equal(streaming.getStreamerActiveStreamMetadata().id,'fixture-game');assert.equal(f.posts.length,0);
  vm.runInNewContext(S.nativeRunStateSnippet('stream',false),{window:f.env.win});
  assert.equal(streaming.getStreamerActiveStreamMetadata,previous);
});

test('429 retry_after propagates retryAt and traffic guard covers claim-reward',async()=>{
  const f=environment();
  const client=f.env.cache.b.exports.http;
  client.post=async()=>({status:429,body:{retry_after:95}});
  const before=Date.now();
  const res=await nativeQuestRequest({id:'quest',type:'PLAY_ACTIVITY',operation:'activity',expectedUserId:f.id},f.env);
  assert.equal(res.ok,false);
  assert.equal(res.reason,'cooldown');
  assert.ok(res.retryAt>=before+94000);
  const {installDiscordTraffic}=require('../src/main/discordTraffic');
  const win={};
  const traffic=installDiscordTraffic(win,null);
  traffic.observe(429,'/quests/1234567890/claim-reward',{body:{retry_after:70}});
  assert.ok(traffic.until>=before+69000);
});

test('HTTP discovery prefers full RestAPI objects exposing del',async()=>{
  const id='123456789012345678';
  let partialProbes=0,fullProbes=0;
  const partial={get:async()=>{partialProbes++;return{status:200,body:{}};},post:async()=>({status:200,body:{}}),put(){},patch(){}};
  const full={get:async()=>{fullProbes++;return{status:200,body:{id}};},post:async()=>({status:200,body:{progress:{WATCH_VIDEO:{value:10}},completed_at:'ok'}}),put(){},patch(){},del(){}};
  const quest={userStatus:{enrolledAt:1,progress:{WATCH_VIDEO:{value:0}}}};
  const env={win:{__orbDiscordTraffic:{guarded:true}},userId:id,getUserId:()=>id,store:{getQuest:()=>quest},cache:{first:{exports:partial},second:{exports:full}},webpack:{findStore:()=>null}};
  const res=await nativeQuestRequest({id:'q1',type:'WATCH_VIDEO',operation:'video',expectedUserId:id,payload:{timestamp:5}},env);
  assert.equal(res.ok,true);
  assert.equal(fullProbes,1);
  assert.equal(partialProbes,0);
});

test('game hook is registered and restored when its renderer run is cancelled',async()=>{
  const vm=require('node:vm'),S=require('../src/main/quests'),f=environment();
  const realGames=()=>[],realForPid=()=>undefined;
  const dispatched=[];
  const runningStore={getRunningGames:realGames,getGameForPID:realForPid};
  f.env.webpack.findStore=name=>name==='RunningGameStore'?runningStore:null;
  f.env.webpack.find=fn=>{const d={dispatch:e=>dispatched.push(e),register:()=>{}};return fn(d)?d:null;};
  vm.runInNewContext(S.nativeRunStateSnippet('game',true),{window:f.env.win});
  const result=await nativeQuestRequest({id:'quest',type:'PLAY_ON_DESKTOP_V2',operation:'setup-game',expectedUserId:f.id,runToken:'game',payload:{application_id:'fixture-game',pid:4321,name:'Fixture Game'}},f.env);
  assert.equal(result.ok,true);
  assert.equal(result.pid,4321);
  assert.equal(runningStore.getRunningGames()[0].id,'fixture-game');
  assert.equal(runningStore.getGameForPID(4321).name,'Fixture Game');
  assert.equal(dispatched.length,1);
  assert.equal(dispatched[0].type,'RUNNING_GAMES_CHANGE');
  vm.runInNewContext(S.nativeRunStateSnippet('game',false),{window:f.env.win});
  assert.equal(runningStore.getRunningGames,realGames);
  assert.equal(runningStore.getGameForPID,realForPid);
  assert.equal(dispatched.length,2);
  assert.equal(dispatched[1].removed[0].id,'fixture-game');
});

test('queue routes Activity and desktop V2 correctly and advances after a stalled quest',async()=>{
  class Manager{};installNativeQuestController(Manager,{snippets:{listCandidatesSnippet:()=> 'LIST'},sleep:async()=>{}});
  const account={id:'a'},events=[],manager=new Manager();let picked;
  manager.store={getAccount:()=>account,getSettings:()=>({})};manager.requireAccountReady=()=>null;manager.questExcluded=()=>false;manager.log=()=>{};manager.emit=(...args)=>events.push(args);
  const quests=[{id:'activity',name:'Activity',enrolled:true,taskTypes:['PLAY_ACTIVITY'],taskTarget:10},{id:'v2',name:'Desktop',enrolled:true,taskTypes:['PLAY_ON_DESKTOP_V2'],taskTarget:10}];
  const inst={id:'a',lifecycle:1,drip:{queue:['activity','v2'],paused:false},cdp:{connected:true,evaluate:async()=>({ok:true,candidates:quests})}};
  manager.runActivityQuest=async(_i,q)=>{picked=q.id;return{ok:false,reason:'stalled'};};
  manager.runGameQuest=async(_i,q)=>{picked=q.id;return{ok:true,completed:true};};manager.forgetQueueQuests=()=>{};
  manager.skipQueuedQuest=(_i,q)=>{inst.drip.queue=inst.drip.queue.filter(id=>id!==q.id);};
  await manager.dripTick(inst);assert.equal(picked,'activity');assert.deepEqual(inst.drip.queue,['v2','activity']);assert.equal(inst.drip.busy,false);
  await manager.dripTick(inst);assert.equal(picked,'v2');assert.deepEqual(inst.drip.queue,['activity']);assert.equal(events.some(e=>e[0]==='quests:finished'&&e[1]?.questId==='v2'),true);
});

test('queue routes desktop V2 and stream quests through runGameQuest and runStreamQuest',async()=>{
  class Manager{};installNativeQuestController(Manager,{snippets:{listCandidatesSnippet:()=> 'LIST'},sleep:async()=>{}});
  const account={id:'a'},called=[],manager=new Manager();
  manager.store={getAccount:()=>account,getSettings:()=>({})};manager.requireAccountReady=()=>null;manager.questExcluded=()=>false;manager.log=()=>{};manager.emit=()=>{};manager.forgetQueueQuests=()=>{};
  const quests=[{id:'d2',name:'Desktop V2',enrolled:true,taskTypes:['PLAY_ON_DESKTOP_V2'],taskTarget:10},{id:'st',name:'Stream',enrolled:true,taskTypes:['STREAM_ON_DESKTOP'],taskTarget:10}];
  const inst={id:'a',lifecycle:1,drip:{queue:['d2','st'],paused:false},cdp:{connected:true,evaluate:async()=>({ok:true,candidates:quests})}};
  manager.runGameQuest=async(_i,q)=>{called.push('game:'+q.id);return{ok:true,completed:true};};
  manager.runStreamQuest=async(_i,q)=>{called.push('stream:'+q.id);return{ok:true,completed:true};};
  await manager.dripTick(inst);
  await manager.dripTick(inst);
  assert.deepEqual(called,['game:d2','stream:st']);
  assert.deepEqual(inst.drip.queue,[]);
});

test('autoClaim claims pending completed quests once per quest with platform mapping',async()=>{
  class Manager{};
  const snippets={listCandidatesSnippet:()=>'LIST',verifiedQuestSnippet:(id,type,op,payload)=>JSON.stringify({id,type,op,payload})};
  installNativeQuestController(Manager,{snippets,sleep:async()=>{}});
  const account={id:'a',discordId:'123456789012345678'},calls=[],events=[];
  const manager=new Manager();
  manager.store={getAccount:()=>account,getSettings:()=>({autoClaim:true})};
  manager.requireAccountReady=()=>null;manager.questExcluded=()=>false;manager.log=()=>{};manager.emit=(...args)=>events.push(args);manager.forgetQueueQuests=()=>{};
  const claimable=[{id:'c1',name:'PS Quest',taskTypes:['PLAY_ON_PLAYSTATION'],taskType:'PLAY_ON_PLAYSTATION'}];
  const inst={id:'a',lifecycle:1,drip:{queue:['q1'],paused:false},cdp:{connected:true,evaluate:async code=>{
    if(code==='LIST')return{ok:true,candidates:[],claimable};
    const req=JSON.parse(code);calls.push(req);return{ok:true,claimed:true};
  }}};
  await manager.dripTick(inst);
  assert.equal(calls.length,1);
  assert.equal(calls[0].op,'claim');
  assert.equal(calls[0].payload.platform,3);
  assert.equal(calls[0].payload.location,11);
  assert.equal(events.some(e=>e[0]==='quests:finished'&&e[1]?.questId==='c1'),true);
  // Same quest is not claimed a second time in the same session.
  inst.drip.queue=['q1'];
  await manager.dripTick(inst);
  assert.equal(calls.length,1);
  // Disabled autoClaim never sends a claim request.
  manager.store.getSettings=()=>({autoClaim:false});
  inst.autoClaimAttempted.clear();
  inst.drip.queue=['q1'];
  await manager.dripTick(inst);
  assert.equal(calls.length,1);
});

test('desktop game heartbeat uses game:<appId> stream_key and omits null application_id while keeping stream/activity unchanged',async()=>{
  for(const type of ['PLAY_ON_DESKTOP','PLAY_ON_DESKTOP_V2']){
    const f=environment();
    f.quest.userStatus.progress={[type]:{value:0}};
    const res=await nativeQuestRequest({id:'q-game',type,operation:'heartbeat',expectedUserId:f.id,payload:{application_id:'app-777',terminal:false}},f.env);
    assert.equal(res.ok,true);
    const body=f.posts[0][0].body;
    assert.equal(body.stream_key,'game:app-777');
    assert.equal(body.application_id,'app-777');

    const fNull=environment();
    fNull.quest.userStatus.progress={[type]:{value:0}};
    const resNull=await nativeQuestRequest({id:'q-game-null',type,operation:'heartbeat',expectedUserId:fNull.id,payload:{application_id:null,terminal:false}},fNull.env);
    assert.equal(resNull.ok,true);
    const bodyNull=fNull.posts[0][0].body;
    assert.equal(bodyNull.stream_key,'game:q-game-null');
    assert.equal(Object.prototype.hasOwnProperty.call(bodyNull,'application_id'),false);
  }

  const fStream=environment();
  fStream.quest.userStatus.progress={STREAM_ON_DESKTOP:{value:0}};
  fStream.env.webpack.findStore=()=>({getVoiceStateForUser:()=>({guildId:'g1',channelId:'c1'})});
  const resStream=await nativeQuestRequest({id:'q-stream',type:'STREAM_ON_DESKTOP',operation:'heartbeat',expectedUserId:fStream.id,payload:{application_id:'app-1',terminal:false}},fStream.env);
  assert.equal(resStream.ok,true);
  assert.equal(fStream.posts[0][0].body.stream_key,`guild:g1:c1:${fStream.id}`);
});

test('console heartbeat omits null application_id so only platform and terminal are sent',async()=>{
  for(const [type,platform] of [['PLAY_ON_PLAYSTATION',3],['PLAY_ON_XBOX',2],['PLAY_ON_CONSOLE',2]]){
    const f=environment();
    f.quest.userStatus.progress={[type]:{value:0}};
    const res=await nativeQuestRequest({id:'q-console',type,operation:'heartbeat',expectedUserId:f.id,payload:{application_id:null,platform,terminal:true}},f.env);
    assert.equal(res.ok,true);
    const body=f.posts[0][0].body;
    assert.equal(Object.prototype.hasOwnProperty.call(body,'application_id'),false);
    assert.deepEqual(body,{platform,terminal:true});
  }
});

test('HTTP 403 returns quest-forbidden while HTTP 401 stays cooldown, and runVerifiedQuest propagates quest-forbidden',async()=>{
  const f403=environment();
  f403.env.cache.b.exports.http.post=async()=>({status:403,body:{code:50001,message:'Missing Access'}});
  const r403=await nativeQuestRequest({id:'quest',type:'PLAY_ON_DESKTOP_V2',operation:'heartbeat',expectedUserId:f403.id,payload:{application_id:'app-1',terminal:false}},f403.env);
  assert.deepEqual(r403,{ok:false,reason:'quest-forbidden',status:403});

  const fErr=environment();
  fErr.env.cache.b.exports.http.post=async()=>{throw Object.assign(new Error('Forbidden'),{status:403});};
  const rErr=await nativeQuestRequest({id:'quest',type:'WATCH_VIDEO',operation:'video',expectedUserId:fErr.id,payload:{timestamp:5}},fErr.env);
  assert.deepEqual(rErr,{ok:false,reason:'quest-forbidden',status:403});

  const f401=environment();
  f401.env.cache.b.exports.http.post=async()=>({status:401,body:{message:'Unauthorized'}});
  const r401=await nativeQuestRequest({id:'quest',type:'WATCH_VIDEO',operation:'video',expectedUserId:f401.id,payload:{timestamp:5}},f401.env);
  assert.deepEqual(r401,{ok:false,reason:'cooldown',status:401});

  const c=clock();
  const runResult=await runVerifiedQuest({target:10,...c,read:async()=>({ok:true,progress:0}),step:async()=>r403});
  assert.equal(runResult.ok,false);
  assert.equal(runResult.reason,'quest-forbidden');
});

test('discordTraffic tracks distinct consecutive 403 quests across enroll, heartbeat, and video-progress',()=>{
  const {installDiscordTraffic}=require('../src/main/discordTraffic');
  const traffic=installDiscordTraffic({},null);

  // Same quest retrying heartbeat multiple times only counts once and does not block.
  traffic.observe(403,'/quests/q1/heartbeat',{status:403});
  traffic.observe(403,'/quests/q1/heartbeat',{status:403});
  traffic.observe(403,'/quests/q1/enroll',{status:403});
  assert.deepEqual(traffic.consecutive403Quests,['q1']);
  assert.equal(traffic.consecutiveQuest403,1);
  assert.equal(traffic.consecutiveEnroll403,1);
  assert.equal(traffic.blocked,null);

  // Second distinct quest hitting video-progress 403 blocks the traffic guard.
  traffic.observe(403,'/quests/q2/video-progress',{status:403});
  assert.deepEqual(traffic.consecutive403Quests,['q1','q2']);
  assert.equal(traffic.consecutiveQuest403,2);
  assert.equal(traffic.blocked,403);

  // resume() clears blocked and resets distinct quest list.
  assert.equal(traffic.resume(),true);
  assert.equal(traffic.blocked,null);
  assert.deepEqual(traffic.consecutive403Quests,[]);
  assert.equal(traffic.consecutiveQuest403,0);
  assert.equal(traffic.consecutiveEnroll403,0);

  // 200 on /quests resets streak as well.
  traffic.observe(403,'/quests/q3/video-progress',{status:403});
  assert.equal(traffic.consecutiveQuest403,1);
  traffic.observe(200,'/quests/q4/heartbeat',{status:200,ok:true});
  assert.equal(traffic.consecutiveQuest403,0);

  // Immediate blocks remain for 401 and GET /quests or claim-reward 403.
  for(const [status,route] of [[401,'/quests/q1/heartbeat'],[403,'/quests/@me'],[403,'/quests/q1/claim-reward']]){
    const t=installDiscordTraffic({},null);
    t.observe(status,route,{status});
    assert.equal(t.blocked,status,route+' should block immediately on '+status);
  }
});
