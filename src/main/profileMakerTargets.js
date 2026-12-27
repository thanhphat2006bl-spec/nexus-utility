'use strict';
const M=require('./profileMakerModel');
function guildId(value){if(value===null||value===undefined)return null;if(!M.isId(value))throw Error('Hãy chọn một máy chủ hợp lệ.');return value;}
function serverSelection(value,current){
 const chosen=M.selection(value);

 for(const key of ['status','badges','tag','bannerColor'])delete chosen[key];
 return chosen;
}
function serverProfile(raw,id,balance){
 if(!M.isId(id)||raw?.guild_member_profile?.guild_id!==id||!raw.guild_member||raw.user?.id!==raw.guild_member.user?.id&&raw.guild_member.user?.id!==undefined)throw Error('Discord không xác nhận hồ sơ máy chủ đã chọn.');
 const member=raw.guild_member;
 const p=M.profile({...raw,user:{...raw.user,avatar:member.avatar??null,global_name:member.nick??null,avatar_decoration_data:member.avatar_decoration_data??null,collectibles:member.collectibles??{},display_name_styles:member.display_name_styles??null},user_profile:raw.guild_member_profile},balance);
 p.guildId=id;return p;
}
function targets(result,expectedId){
 if(result?.userId!==expectedId||typeof result.canChooseServer!=='boolean'||!Array.isArray(result.servers))throw Error('Discord không thể xác nhận các hồ sơ khả dụng.');
 const seen=new Set(),servers=[];
 for(const g of result.servers.slice(0,1000)){
  if(!M.isId(g?.id)||seen.has(g.id)||typeof g.name!=='string')continue;seen.add(g.id);
  let iconUrl=null;try{const u=new URL(g.iconUrl);if(u.origin==='https://cdn.discordapp.com'&&new RegExp('^/icons/'+g.id+'/(?:a_)?[a-f0-9]{32}\\.(?:png|webp|gif)$').test(u.pathname)&&!u.username&&!u.password)iconUrl=u.href;}catch{}
  servers.push({id:g.id,name:g.name.slice(0,100),iconUrl});
 }
 return{canChooseServer:result.canChooseServer,servers:result.canChooseServer?servers.sort((a,b)=>a.name.localeCompare(b.name)):[]};
}
module.exports={guildId,serverSelection,serverProfile,targets};
