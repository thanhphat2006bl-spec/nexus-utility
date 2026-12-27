'use strict';
const M=require('./profileMakerModel'),Preferences=require('../shared/profileMakerPreferences');
function gifSnapshot(state,value,media,options){
 const chosen=M.selection(value),p=structuredClone(state.profile),items=[];
 for(const type of M.TYPES){const sku=chosen.slots[type];if(!sku)continue;const item=state.items.find(i=>i.type===type&&i.skuId===sku);if(!item)throw Error('A preset decoration is unavailable. Refresh the Shop before sharing.');items.push(structuredClone(item));}
 p.slots={...chosen.slots};p.colors=chosen.autoColors&&chosen.autoColorsActive!==false?M.themeFor(chosen,state.items,p.colors):[...chosen.colors];
 p.customTheme=!(chosen.autoColorsActive===false&&!p.customTheme&&p.colors.every((c,i)=>c===state.profile.colors[i]));
 if(chosen.name){p.globalName=chosen.name.text;p.displayName=chosen.name.text||p.username;if(chosen.name.style!==undefined)p.nameStyle=structuredClone(chosen.name.style);}
 for(const key of ['bio','pronouns'])if(chosen[key]!==undefined)p[key]=chosen[key];
 if(chosen.bannerColor!==undefined)p.accentColor=chosen.bannerColor;
 if(chosen.status){p.status=chosen.status;p.presence=chosen.status==='invisible'?'offline':chosen.status;}
 if(chosen.tag!==undefined){p.tag=chosen.tag;p.currentTag=chosen.tag===null?null:p.availableTags?.find(t=>t.guildId===chosen.tag)||p.currentTag;if(chosen.tag!==null&&p.currentTag?.guildId!==chosen.tag)throw Error('The selected server tag is unavailable.');}
 if(chosen.badges&&p.badgeCatalog){const target=Preferences.resolveBadges(chosen.badges,p.badgeCatalog);p.badges=target.order.filter(id=>!target.hidden.includes(id)).map(id=>p.badgeCatalog.find(b=>b.id===id)).filter(Boolean).map(b=>({id:String(b.id),label:b.label,iconUrl:b.iconUrl}));}
 for(const key of ['avatar','banner'])if(chosen.images?.[key]!==undefined){
  if(chosen.images[key]===null){p[key+'Hash']=null;p[key+'Url']=key==='banner'?null:'https://cdn.discordapp.com/embed/avatars/'+Number((BigInt(p.id)>>22n)%6n)+'.png';}
  else{if(!media)throw Error('Profile image storage is unavailable.');p[key+'Url']=media.preview(p.id,chosen.images[key]).dataUrl;}
 }
 return{ok:true,profile:p,items,presets:[],pending:[],mutationPending:false,renderOptions:{knownPresence:true,nativeNameFont:p.nameStyle?.fontId??null,exportOptions:require('./profileGif/options').exportOptions(options)}};
}
module.exports={gifSnapshot};
