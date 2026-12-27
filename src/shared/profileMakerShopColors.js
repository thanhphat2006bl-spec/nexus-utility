'use strict';
((root,factory)=>{const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.ProfileMakerShopColors=api;})(globalThis,()=>{

  const white='#ffffff',dark='#41434a';
  const luminance=hex=>{
    const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(c=>c<=.03928?c/12.92:((c+.055)/1.055)**2.4);
    return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
  };
  const contrast=(a,b)=>(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
  function checkColor(color){const l=luminance(color);return contrast(l,luminance(white))>contrast(l,luminance(dark))?white:dark;}
  const palette=Object.freeze([
    ['PURPLE','Tím','#9b59b6'],['BLUE','Xanh dương','#3498db'],['GREEN','Xanh lá','#2ecc71'],['BROWN','Nâu','#a0522d'],['YELLOW','Vàng','#f1c40f'],
    ['ORANGE','Cam','#e67e22'],['RED','Đỏ','#e74c3c'],['PINK','Hồng','#ec407a'],['WHITE','Trắng','#ffffff'],['BLACK','Đen','#262626'],
  ].map(([key,label,color])=>Object.freeze({id:'COLLECTIBLES_COLOR_'+key,label,color,checkColor:checkColor(color)})));
  const ids=new Set(palette.map(c=>c.id));
  function normalize(value=[]){
    if(!Array.isArray(value)||value.length>10||value.some(id=>typeof id!=='string'||!ids.has(id)))throw Error('Vui lòng chọn màu Cửa hàng hợp lệ.');
    const selected=new Set(value);return palette.filter(c=>selected.has(c.id)).map(c=>c.id);
  }
  function listing(items,skus,{type,orbOnly=false,colors=[],search=''}={}){
    const eligible=items.filter(i=>(type==='all'||i.type===type)&&(!orbOnly||i.orbs!==null)),bySku=new Map(eligible.map(i=>[i.skuId,i]));
    const result=[],seen=new Set();

    if(normalize(colors).length||search.trim()){
      for(const sku of skus){const item=bySku.get(sku);if(!item||seen.has(sku))continue;seen.add(sku);result.push({id:sku,name:item.name,defaultSku:sku,variants:[item]});}
      return result;
    }
    const groups=new Map();
    for(const item of eligible){const id=item.variantGroupId||item.skuId;if(!groups.has(id))groups.set(id,{id,name:item.groupName||item.name,variants:[]});groups.get(id).variants.push(item);}
    for(const sku of skus){const item=bySku.get(sku),id=item&&(item.variantGroupId||sku);if(!item||seen.has(id))continue;seen.add(id);result.push({...groups.get(id),defaultSku:sku});}
    return result;
  }
  return Object.freeze({palette,normalize,listing});
});
