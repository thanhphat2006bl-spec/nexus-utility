'use strict';
const {parentPort,workerData}=require('node:worker_threads');
const {GifReader}=require('./vendor/omggif.cjs');
const {GIFEncoder,quantize,applyPalette}=require('./vendor/gifenc.cjs');

function cropGif(bytes,rect,kind){
  const {inspect,cropRect,LIMIT}=require('./profileMakerMedia');const info=inspect(Buffer.from(bytes));cropRect(info,kind,rect);
  const reader=new GifReader(bytes),width=kind==='banner'?1020:512,height=kind==='banner'?360:512;
  const canvas=new Uint8Array(info.width*info.height*4);
  function render(step){
  canvas.fill(0);const gif=GIFEncoder();let previous=null,restore=null;
  for(let n=0;n<reader.numFrames();n++){
    if(previous?.disposal===2)for(let y=previous.y;y<previous.y+previous.height;y++)canvas.fill(0,(y*info.width+previous.x)*4,(y*info.width+previous.x+previous.width)*4);
    if(previous?.disposal===3&&restore)canvas.set(restore);
    const frame=reader.frameInfo(n);restore=frame.disposal===3?canvas.slice():null;reader.decodeAndBlitFrameRGBA(n,canvas);
    previous=frame;
    if(n%step!==0)continue;
    const out=new Uint8Array(width*height*4);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const src=(Math.min(info.height-1,Math.floor(rect.y+(y+.5)*rect.height/height))*info.width+Math.min(info.width-1,Math.floor(rect.x+(x+.5)*rect.width/width)))*4,dst=(y*width+x)*4;
      out.set(canvas.subarray(src,src+4),dst);
    }
    const palette=quantize(out,256,{format:'rgba4444',oneBitAlpha:true}),transparentIndex=palette.findIndex(c=>c[3]===0);
    const indexed=applyPalette(out,palette,'rgba4444');

    let delay=frame.delay*10;if(step>1){delay=0;for(let j=n;j<Math.min(reader.numFrames(),n+step);j++){const ms=reader.frameInfo(j).delay*10;delay+=ms<=10?100:ms;}}
    gif.writeFrame(indexed,width,height,{palette,delay,repeat:reader.loopCount()??-1,dispose:2,transparent:transparentIndex>=0,transparentIndex:Math.max(0,transparentIndex)});
    if(gif.bytesView().length>=LIMIT)throw Object.assign(Error('Prepared GIF needs fewer frames'),{outputLimit:true});
  }
  gif.finish();return Buffer.from(gif.bytes());
  }

  const maxStep=Math.max(1,Math.ceil(reader.numFrames()/2));
  let step=Math.min(maxStep,Math.max(1,Math.ceil(reader.numFrames()*width*height/180000000)));
  for(;;){try{return render(step);}catch(e){if(!e.outputLimit||step>=maxStep)throw e;step=Math.min(maxStep,step*2);}}
}
if(parentPort){try{parentPort.postMessage({bytes:cropGif(workerData.bytes,workerData.rect,workerData.kind)});}catch(e){parentPort.postMessage({error:e.message});}}
module.exports={cropGif};
