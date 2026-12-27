'use strict';
const EXPORT_CSS=`
html,body{margin:0!important;padding:0!important;width:100%;height:100%;overflow:hidden!important;background:transparent!important;}
#host{width:800px;height:1100px;}
body.exporting #host{width:100%;height:auto;}
body.exporting .pm-dialog{display:block!important;position:relative;width:100%!important;height:auto!important;min-height:0!important;border:0!important;border-radius:0!important;background:transparent!important;box-shadow:none!important;overflow:visible!important;container-type:normal;}
body.exporting #pm-view>*:not(#export-card){display:none!important;}
#export-card{display:block;width:max-content;margin:0 auto;padding:10px 12px;}
#export-card .pm-profile-fit{position:relative!important;left:auto!important;top:auto!important;transform:none!important;}
#export-card .profile-card{pointer-events:none;}
#export-card .profile-content h3:not(:has(.pm-name-styles)){font-weight:600;}
#export-card .pm-native-menu{display:none!important;}
#export-card .pm-profile-inner{padding-bottom:0;}
#export-card .pm-text-empty,#export-card .pm-tag-empty{display:none!important;}
#export-card .pm-badges-editor:not(:has(img)){display:none!important;}
body.unknown-presence #export-card .profile-avatar .presence{visibility:hidden!important;}
#export-card .profile-card .effects{opacity:1!important;transition:none!important;}
#export-card .pm-photo-pencil{display:none!important;}
#export-card .pm-direct-edit{cursor:default!important;outline:none!important;}
#export-card .bio{height:auto;min-height:0;max-height:180px;scrollbar-width:none!important;}
#export-card .bio::-webkit-scrollbar{display:none!important;}
`;
const MODULES=['profileMakerColors','profileMakerPreferences','profileMakerNames','profileMakerPricing','profileMakerEffects','profileMakerShopColors'];
function compactBio(value){const lines=value.split('\n');while(lines.length&&/^[\s\p{Default_Ignorable_Code_Point}]*$/u.test(lines.at(-1)))lines.pop();return lines.join('\n');}
const scriptJson=data=>JSON.stringify(data).replace(/[<>&\u2028\u2029]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
function pageHtml({base,data,embeddedApi=false}){
 const payload=scriptJson(data),id=scriptJson(data.profile.id);
 const api=embeddedApi?`const data=${payload};window.api={invoke:async name=>{if(name==='profileMaker:open')return{ok:true,session:'read-only-profile-export'};if(name==='profileMaker:close')return{ok:true};if(name==='profileMaker:load')return structuredClone(data);if(name==='profileMaker:popular')return{ok:true,skus:data.items.map(i=>i.skuId),offset:0,total:data.items.length,hasMore:false};throw Error('Read-only export');}};`:'';
 const font=data.renderOptions?.nativeNameFont===17?'@font-face{font-display:block;font-family:Pricedown;font-style:normal;font-weight:700;src:url("assets/discord-native/name-styles/a7bafac436428e6c.woff2") format("woff2")}#pm-display-name .dnsFont__89a31{font-family:Pricedown,"PM gg sans",Arial,sans-serif!important}':'';
 return`<!doctype html><html><head><meta charset="utf-8"><base href="${base}"><link rel="stylesheet" href="styles.css"><link rel="stylesheet" href="profile-maker.css"><link rel="stylesheet" href="assets/discord-native/name-styles/native.css"><style>${EXPORT_CSS}${font}</style></head><body><main id="host" data-account-id=${id}></main><script>window.toast=message=>{(window.exportErrors||=[]).push(message)};${api}</script>${MODULES.map(m=>`<script src="../shared/${m}.js"></script>`).join('')}<script src="profile-maker.js"></script></body></html>`;
}
module.exports={EXPORT_CSS,MODULES,pageHtml,scriptJson,compactBio};
