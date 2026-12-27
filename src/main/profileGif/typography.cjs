'use strict';

const EXPECTED={name:{fontSize:'20px',fontWeight:'600',lineHeight:'24px'},username:{fontSize:'14px',fontWeight:'400',lineHeight:'18px'},pronouns:{fontSize:'14px',fontWeight:'400',lineHeight:'18px'},bio:{fontSize:'14px',fontWeight:'400',lineHeight:'20px'},tag:{fontSize:'12px',fontWeight:'600',lineHeight:'16px'},watermark:{fontSize:'10px',fontWeight:'600',lineHeight:'16px'}};

function readTypography(){
 const selectors={name:'#pm-display-name',username:'#pm-username',pronouns:'#pm-pronouns',bio:'#pm-bio',tag:'#pm-server-tag',watermark:'#profile-gif-watermark'};
 const fields={};for(const [key,selector]of Object.entries(selectors)){
  const node=document.querySelector(selector);if(!node||!node.getClientRects().length)continue;const s=getComputedStyle(node),styled=key==='name'&&!!node.querySelector('.pm-name-styles'),leaf=styled?node.querySelector('.dnsFont__89a31'):node,face=getComputedStyle(leaf);
  const primary=face.fontFamily.split(',')[0].replace(/["']/g,'').trim(),faces=[...document.fonts].filter(f=>f.family.replace(/["']/g,'')===primary);
  fields[key]={fontFamily:face.fontFamily,fontSize:s.fontSize,fontWeight:s.fontWeight,lineHeight:s.lineHeight,fontStyle:s.fontStyle,fontSynthesis:face.fontSynthesis,styled,loaded:faces.some(f=>f.status==='loaded')&&document.fonts.check(`${face.fontWeight} ${face.fontSize} "${primary}"`)};
 }
 return{fontsReady:document.fonts.status==='loaded',fields};
}
function validateTypography(proof,nameFontId=null){
 if(!proof?.fontsReady)throw Error('Profile fonts are not ready');
 for(const [key,style]of Object.entries(proof.fields)){
  const expected=EXPECTED[key];if(!expected)continue;
  for(const field of ['fontSize','fontWeight','lineHeight']){

   if(key==='name'&&style.styled&&field!=='fontSize')continue;
   if(style[field]!==expected[field])throw Error('Profile typography mismatch: '+key+' '+field);
  }
  if(!style.loaded||!style.styled&&!style.fontFamily.includes('PM gg sans'))throw Error('Native profile font unavailable: '+key);
  if(style.styled&&style.fontSynthesis!=='none')throw Error('Styled names must not use synthetic bold');
 }
 for(const key of ['name','username'])if(!proof.fields[key])throw Error('Profile typography missing: '+key);
 const families={11:'PM gg sans',12:'Tempo',3:'Sakura',4:'Jellybean',6:'Modern',7:'Medieval',8:'8Bit',10:'Vampyre',13:'Monkey Bars',14:'Mainframe',15:'Headbang',16:'Journal',17:'Pricedown'};
 if(nameFontId!==null){const expected=families[nameFontId],actual=proof.fields.name.fontFamily.split(',')[0].replace(/["']/g,'').trim();if(!expected||actual!==expected)throw Error('Native display-name typeface mismatch');}
 return true;
}
module.exports={EXPECTED,readTypography,validateTypography};
