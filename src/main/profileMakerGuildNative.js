'use strict';

async function nativeGuildProfile({input,request,guilds,dispatcher,owned,canEditServer,markMutation}){
 const id=input.guildId,s=input.selection;
 const joined=()=>/^\d{17,22}$/.test(id)&&!!guilds?.getGuilds?.()?.[id]&&canEditServer(id);
 if(!joined())throw Error('Bạn không còn ở trong máy chủ đã chọn. Hãy chọn hồ sơ khác.');
 if(!dispatcher)throw Error('Kết nối hồ sơ máy chủ của Discord hiện không khả dụng.');
 const query={guild_id:id,with_mutual_guilds:false,with_mutual_friends:false};
 const raw=(await request('get','/users/'+input.expectedUserId+'/profile',null,query)).body;
 if(raw?.user?.id!==input.expectedUserId||raw.premium_type!==2||raw.guild_member_profile?.guild_id!==id||!raw.guild_member)throw Error('Tài khoản này không thể đặt hồ sơ cho máy chủ đó.');
 const member=raw.guild_member,p=raw.guild_member_profile;
 if(['status','badges','tag','bannerColor'].some(k=>s[k]!==undefined))throw Error('Không thể thay đổi cài đặt toàn tài khoản khi xác nhận hồ sơ máy chủ.');
 const available=new Set([...owned,raw.user.avatar_decoration_data?.sku_id,member.avatar_decoration_data?.sku_id,raw.user.collectibles?.nameplate?.sku_id,member.collectibles?.nameplate?.sku_id,...(raw.user_profile?.collectibles||[]).map(i=>i.sku_id),...(p.collectibles||[]).map(i=>i.sku_id)].filter(Boolean));
 if(['avatar','effect','frame','nameplate'].some(k=>s.slots[k]&&!available.has(s.slots[k])))throw Error('Một đồ trang trí đã chọn chưa được sở hữu. Hãy làm mới Cửa hàng trước.');
 for(const field of ['bio','pronouns'])if(s[field]!==undefined&&(typeof s[field]!=='string'||s[field].length>(field==='bio'?300:40)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(s[field])))throw Error('Hãy nhập nội dung hồ sơ máy chủ hợp lệ.');
 if(s.name&&(s.name.text!==null&&(typeof s.name.text!=='string'||!s.name.text.trim()||s.name.text.length>32||/[\u0000-\u001f\u007f]/u.test(s.name.text))))throw Error('Hãy nhập biệt danh máy chủ hợp lệ.');
 if(s.name?.style!==undefined&&s.name.style!==null){const v=s.name.style,count={1:1,2:2,3:1,4:1,5:1,6:2,7:5,8:4};if(![11,12,3,4,6,7,8,10,13,14,15,16].includes(v?.fontId)||!Object.hasOwn(count,v?.effectId)||!Array.isArray(v.colors)||(!(v.effectId===1&&v.colors.length===0)&&v.colors.length!==count[v.effectId])||v.colors.some(c=>!/^#[\da-f]{6}$/i.test(c)))throw Error('Hãy chọn kiểu tên hợp lệ.');}
 if(!Array.isArray(s.colors)||s.colors.length!==2||s.colors.some(c=>!/^#[\da-f]{6}$/i.test(c)))throw Error('Hãy chọn màu hồ sơ hợp lệ.');
 if(s.images!==undefined){
  if(!s.images||!input.images||Object.keys(s.images).some(k=>!['avatar','banner'].includes(k)))throw Error('Ảnh hồ sơ máy chủ không hợp lệ.');
  for(const[k,v]of Object.entries(s.images))if(v===null?input.images[k]!==null:typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v)||typeof input.images[k]!=='string'||input.images[k].length>14000000||!/^data:image\/(png|jpeg|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(input.images[k]))throw Error('Ảnh máy chủ tải lên không hợp lệ.');
 }
 const sameSet=(a,b)=>a.length===b.length&&a.every(v=>b.includes(v));
 const collectibles=(p.collectibles||[]).filter(i=>![1,3].includes(i.type)&&/^\d{17,22}$/.test(i.sku_id)).map(i=>i.sku_id);
 for(const k of ['effect','frame'])if(s.slots[k])collectibles.push(s.slots[k]);
 const memberBody={},profileBody={};
 if((member.avatar_decoration_data?.sku_id||null)!==s.slots.avatar)memberBody.avatar_decoration_sku_id=s.slots.avatar;
 if((member.collectibles?.nameplate?.sku_id||null)!==s.slots.nameplate)memberBody.collectibles={nameplate:s.slots.nameplate?{sku_id:s.slots.nameplate}:null};
 if(s.name&&(member.nick??null)!==s.name.text)memberBody.nick=s.name.text;
 if(s.name?.style!==undefined){const v=s.name.style,old=member.display_name_styles;if(v===null?old!=null:!old||old.font_id!==v.fontId||old.effect_id!==v.effectId||JSON.stringify(old.colors)!==JSON.stringify(v.colors.map(c=>parseInt(c.slice(1),16))))Object.assign(memberBody,v===null?{display_name_font_id:null,display_name_effect_id:null,display_name_colors:null}:{display_name_font_id:v.fontId,display_name_effect_id:v.effectId,display_name_colors:v.colors.map(c=>parseInt(c.slice(1),16))});}
 if(s.images?.avatar!==undefined)memberBody.avatar=input.images.avatar;
 if(s.images?.banner!==undefined)profileBody.banner=input.images.banner;
 for(const field of ['bio','pronouns'])if(s[field]!==undefined&&s[field]!==String(p[field]||''))profileBody[field]=s[field];
 if(!sameSet((p.collectibles||[]).map(i=>i.sku_id),collectibles))profileBody.collectibles_sku_ids=collectibles;
 if(input.setColors&&JSON.stringify(p.theme_colors)!==JSON.stringify(s.colors.map(c=>parseInt(c.slice(1),16))))profileBody.theme_colors=s.colors.map(c=>parseInt(c.slice(1),16));

 const applied={colors:input.setColors===true,badges:false,badgeOrder:false,status:false,name:s.name!==undefined,nameStyle:s.name?.style!==undefined,tag:false,bannerColor:false,bio:s.bio!==undefined,pronouns:s.pronouns!==undefined,avatar:s.images?.avatar!==undefined,banner:s.images?.banner!==undefined};
 const receipts={};
 if(Object.keys(memberBody).length){
  if(!joined())throw Error('Tư cách thành viên máy chủ đã thay đổi. Hãy xem lại lựa chọn.');markMutation();
  const r=await request('patch','/guilds/'+id+'/members/@me',memberBody);
  if(Object.hasOwn(memberBody,'avatar')&&Object.hasOwn(r.body||{},'avatar'))receipts.avatar=r.body.avatar;
  dispatcher.dispatch({type:'GUILD_MEMBER_PROFILE_UPDATE',guildId:id,guildMember:r.body});
 }
 if(Object.keys(profileBody).length){
  if(!joined())throw Error('Tư cách thành viên máy chủ đã thay đổi. Hãy xem lại lựa chọn.');markMutation();
  const r=await request('patch','/guilds/'+id+'/profile/@me',profileBody),saved=r.body?.guild_member_profile||r.body;
  if(Object.hasOwn(profileBody,'banner')&&Object.hasOwn(saved||{},'banner'))receipts.banner=saved.banner;
  dispatcher.dispatch({type:'USER_PROFILE_UPDATE_SUCCESS',userId:input.expectedUserId,guildId:id,...r.body});
 }
 const saved=(await request('get','/users/'+input.expectedUserId+'/profile',null,query)).body;
 if(saved?.user?.id!==input.expectedUserId||saved.guild_member_profile?.guild_id!==id||!saved.guild_member)throw Error('Discord không xác nhận hồ sơ máy chủ đã chọn.');
 for(const field of ['avatar','banner'])if(applied[field]){
  const hash=(field==='avatar'?saved.guild_member.avatar:saved.guild_member_profile.banner)??null;
  if(!Object.hasOwn(receipts,field)||receipts[field]!==hash||s.images[field]!==null&&!hash||hash!==null&&!/^(?:a_)?[a-f0-9]{32}$/.test(hash))throw Error('Discord không xác nhận '+(field==='avatar'?'ảnh đại diện':'ảnh biểu ngữ')+' máy chủ. Hãy làm mới trước khi áp dụng lại.');
  applied[field+'Hash']=hash;
 }
 return{ok:true,applied,warnings:[],guildId:id};
}
module.exports={nativeGuildProfile};
