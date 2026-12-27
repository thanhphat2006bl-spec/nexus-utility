'use strict';
const DEFAULTS=Object.freeze({status:true,pronouns:true,tag:true,badges:true,bio:true,watermark:false});
function exportOptions(value={}){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!Object.hasOwn(DEFAULTS,key)))throw Error('Choose valid GIF options.');
 const result={...DEFAULTS};for(const key of Object.keys(DEFAULTS))if(value[key]!==undefined){if(typeof value[key]!=='boolean')throw Error('Choose valid GIF options.');result[key]=value[key];}return result;
}

function applyPresentation(options){
 const selectors={status:'.profile-avatar .presence',pronouns:'#pm-pronouns',tag:'#pm-server-tag',badges:'.pm-badges-editor',bio:'#pm-bio'};
 for(const[key,selector]of Object.entries(selectors))for(const node of document.querySelectorAll('#export-card '+selector))if(options[key]===false)node.style.setProperty('display','none','important');
 if(!options.status)document.querySelector('#export-card #pm-custom-status')?.style.setProperty('display','none','important');
 if(!options.tag&&!options.badges)document.querySelector('#export-card .pm-profile-badges')?.style.setProperty('display','none','important');
 return{options:{...options},visible:Object.fromEntries(Object.entries(selectors).map(([key,selector])=>{const node=document.querySelector('#export-card '+selector);return[key,!!node?.getClientRects().length];}))};
}
module.exports={DEFAULTS,exportOptions,applyPresentation};
