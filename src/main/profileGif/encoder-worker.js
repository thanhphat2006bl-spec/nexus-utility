'use strict';
const {parentPort,workerData}=require('node:worker_threads');
const {GIFEncoder,quantize,applyPalette}=require('../vendor/gifenc.cjs');
function rgba(bitmap,{order='bgra',premultiplied=false}={}){const source=new Uint8Array(bitmap),out=new Uint8Array(source.length);for(let i=0;i<source.length;i+=4){const alpha=source[i+3],scale=premultiplied&&alpha?255/alpha:1;out[i]=Math.min(255,Math.round(source[i+(order==='bgra'?2:0)]*scale));out[i+1]=Math.min(255,Math.round(source[i+1]*scale));out[i+2]=Math.min(255,Math.round(source[i+(order==='bgra'?0:2)]*scale));out[i+3]=alpha;}return out;}
function bounds(bitmap,width,height,threshold=128){const bytes=new Uint8Array(bitmap);let left=width,top=height,right=0,bottom=0;for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(bytes[(y*width+x)*4+3]>=threshold){left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+1);bottom=Math.max(bottom,y+1);}return right>left?{x:left,y:top,width:right-left,height:bottom-top}:null;}
function union(a,b){if(!a)return b;if(!b)return a;const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y);return{x,y,width:Math.max(a.x+a.width,b.x+b.width)-x,height:Math.max(a.y+a.height,b.y+b.height)-y};}
function resizeAlpha(source,sw,sh,width,height){const out=new Uint8Array(width*height);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const sx=Math.min(sw-1,Math.floor((x+.5)*sw/width)),sy=Math.min(sh-1,Math.floor((y+.5)*sh/height));out[y*width+x]=source[(sy*sw+sx)*4+3]>=128?255:0;}return out;}
function startEncoder(samples){const palette=quantize(new Uint8Array(samples),255,{format:'rgb565'}).map(c=>c.slice(0,3));while(palette.length<255)palette.push([0,0,0]);palette.push([0,0,0]);return{gif:GIFEncoder(),palette,alphaUnion:null};}
let encoding;
if(parentPort)parentPort.on('message',message=>{try{
 const {id,kind}=message;let result;
 if(kind==='bounds')result=bounds(message.bitmap,message.width,message.height);
 else if(kind==='start'){encoding=startEncoder(message.samples);encoding.pixelFormat=message.pixelFormat;encoding.frames=0;result=true;}
 else if(kind==='frame'){
  if(!encoding)throw Error('GIF encoder is not ready.');const pixels=rgba(message.bitmap,encoding.pixelFormat);
  if(message.alphaSource){const a=resizeAlpha(new Uint8Array(message.alphaSource),message.sourceWidth,message.sourceHeight,message.width,message.height);for(let i=0;i<a.length;i++)pixels[i*4+3]=a[i];}
  const indexed=applyPalette(pixels,encoding.palette.slice(0,255),'rgb565');for(let i=0;i<indexed.length;i++)if(pixels[i*4+3]<128)indexed[i]=255;
  encoding.alphaUnion=union(encoding.alphaUnion,bounds(pixels,message.width,message.height));
  encoding.gif.writeFrame(indexed,message.width,message.height,{...(encoding.frames++===0?{palette:encoding.palette}:{}),delay:message.delay,repeat:0,dispose:2,transparent:true,transparentIndex:255});
  if(encoding.gif.bytesView().length>25*1024*1024)throw Error('This GIF exceeds 25 MB. Your profile was not changed.');result=true;
 }else if(kind==='finish'){
  encoding.gif.finish();result={bytes:encoding.gif.bytes(),alphaUnion:encoding.alphaUnion};encoding=null;
 }else throw Error('Unknown GIF encoder operation.');parentPort.postMessage({id,result});
}catch(error){parentPort.postMessage({id:message.id,error:error.message});}});
module.exports={bounds,union,rgba,resizeAlpha,startEncoder};
