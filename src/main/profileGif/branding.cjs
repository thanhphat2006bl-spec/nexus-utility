'use strict';

async function addInteriorBranding({logo,refresh=false}){
 const card=document.getElementById('pm-profile'),content=card.querySelector('.profile-content');
 let mark=document.getElementById('profile-gif-watermark');
 if(mark&&!refresh)throw Error('Profile branding already present');
 if(!mark){
  mark=document.createElement('div');mark.id='profile-gif-watermark';
  Object.assign(mark.style,{display:'flex',alignItems:'center',gap:'4px',width:'max-content',font:'600 10px/16px "PM gg sans",sans-serif',color:'var(--pm-profile-ink,#dbdee1)',position:'absolute',right:'16px',bottom:'16px',pointerEvents:'none'});
  const identity=card.querySelector('.pm-profile-badges'),chip=getComputedStyle(card.querySelector('.pm-badges-editor'));
  Object.assign(mark.style,{padding:'2px 5px',minHeight:'22px',boxSizing:'border-box',borderRadius:chip.borderRadius,backgroundColor:getComputedStyle(identity).getPropertyValue('--pm-identity-background').trim()});
  const image=document.createElement('img');image.alt='';image.src=logo;image.width=14;image.height=14;image.style.objectFit='contain';
  const text=document.createElement('span');text.textContent='Cahit Projects';mark.append(image,text);content.append(mark);await image.decode();
 }
 await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 const rect=node=>{const r=node.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};};
 const bioNode=document.getElementById('pm-bio'),bio=bioNode.getClientRects().length?rect(bioNode):null;
 const bioText=[];if(bio){const range=document.createRange();range.selectNodeContents(bioNode);for(const r of range.getClientRects())if(r.bottom>bio.y&&r.y<bio.bottom)bioText.push({x:r.x,y:r.y,right:r.right,bottom:Math.min(r.bottom,bio.bottom)});}
 const occupied=[...bioText,...[...card.querySelectorAll('#pm-display-name,#pm-username,#pm-pronouns,#pm-server-tag,#pm-badges img')].filter(n=>n.getClientRects().length).map(rect)];
 const clashes=box=>occupied.some(r=>box.x<r.right+8&&box.right>r.x-8&&box.y<r.bottom+4&&box.bottom>r.y-4);
 let box=rect(mark);if(clashes(box)){

  content.style.paddingBottom='44px';content.dataset.brandingReserve='28';
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));box=rect(mark);
 }
 const profile=rect(card);
 if(box.x<profile.x||box.y<profile.y||box.right>profile.right||box.bottom>profile.bottom||clashes(box))throw Error('Profile branding conflicts with content');

 const masked=[];
 for(const layer of document.querySelectorAll('#pm-effects,#pm-frame-back,#pm-frame-front')){
  const r=rect(layer);if(!r.width||!r.height)continue;
  const left=box.x-r.x-4,top=box.y-r.y-3,right=box.right-r.x+4,bottom=box.bottom-r.y+3;
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${r.width}" height="${r.height}" viewBox="0 0 ${r.width} ${r.height}"><path fill="white" fill-rule="evenodd" d="M0 0H${r.width}V${r.height}H0Z M${left} ${top}H${right}V${bottom}H${left}Z"/></svg>`;
  layer.style.maskImage='url("data:image/svg+xml,'+encodeURIComponent(svg)+'")';layer.style.maskSize='100% 100%';layer.style.maskRepeat='no-repeat';
  masked.push(layer.id);
 }
 const markStyle=getComputedStyle(mark),chipStyle=getComputedStyle(card.querySelector('.pm-badges-editor'));
 return{mode:'interior',text:'Cahit Projects',logo:'premium-orb.png',profileBox:profile,watermarkBox:box,bioBox:bio,bioTextBoxes:bioText,extraPadding:Number(content.dataset.brandingReserve||0),insideProfile:true,overlapsBio:false,protectedFromEffects:true,maskedLayers:masked,chip:{borderRadius:markStyle.borderRadius,identityRadius:chipStyle.borderRadius,background:markStyle.backgroundColor}};
}
module.exports={addInteriorBranding};
