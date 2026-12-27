const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),workspace=path.dirname(root),runtime=path.join(workspace,'orb-farmer'),dist=path.resolve(workspace,process.env.ORB_DIST_DIR||'dist');
function run(command,args,options={}){const result=spawnSync(command,args,{stdio:'inherit',windowsHide:true,...options});if(result.error)throw result.error;if(result.status!==0)throw Error(command+' failed: '+result.status);}
async function main(){
  run(process.execPath,[path.join(__dirname,'check.cjs')]);
  const tests=fs.readdirSync(path.join(root,'tests')).filter(name=>name.endsWith('.test.cjs')).map(name=>path.join(root,'tests',name));
  run(process.execPath,['--test',...tests]);
  run(process.execPath,[path.join(__dirname,'package.cjs')]);
  fs.mkdirSync(dist,{recursive:true});
  const cargo=path.join(workspace,'tools/rust/cargo/bin/cargo.exe');
  const rustEnv={...process.env,RUSTUP_HOME:path.join(workspace,'tools/rust/rustup'),CARGO_HOME:path.join(workspace,'tools/rust/cargo')};
  rustEnv.PATH=path.dirname(cargo)+path.delimiter+process.env.PATH;
  const zipper=path.join(workspace,'tools/7zip/7z.exe');
  if(!fs.existsSync(cargo)||!fs.existsSync(zipper))throw Error('Project-local Rust toolchain and tools/7zip/7z.exe are required.');
  const id=Date.now(),zip=path.join(dist,'runtime-'+id+'.zip'),stub=path.join(dist,'launcher-'+id+'.exe');
  const files=[];
  function walk(directory){for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
    if(/(?:\.bak|\.tmp|\.log)$/.test(entry.name)||['data','profiles','cache','backups'].includes(entry.name.toLowerCase()))continue;
    const file=path.join(directory,entry.name);if(entry.isDirectory())walk(file);else if(entry.isFile())files.push(path.relative(runtime,file));
  }}walk(runtime);
  const list=path.join(dist,'files-'+id+'.txt');fs.writeFileSync(list,files.join('\n'));
  try{
    const manifest=path.join(__dirname,'portable-launcher/Cargo.toml');
    run(cargo,['test','--locked','--manifest-path',manifest],{env:rustEnv});
    run(cargo,['build','--release','--locked','--manifest-path',manifest],{env:rustEnv});
    fs.copyFileSync(path.join(__dirname,'portable-launcher/target/release/orb-portable.exe'),stub);
    run(zipper,['a','-tzip','-mm=Deflate','-mx=3','-mmt=2','-bd','-scsUTF-8',zip,'@'+list],{cwd:runtime,stdio:['ignore','inherit','inherit'],timeout:180000});
    const zipped=fs.readFileSync(zip),footer=Buffer.alloc(56);footer.writeBigInt64LE(BigInt(zipped.length));crypto.createHash('sha256').update(zipped).digest().copy(footer,8);footer.write('ORBCUSTOMZIPv1!!',40,'ascii');
    const destination=path.join(dist,'Orb Farmer Portable.exe'),temporary=destination+'.tmp';
    fs.writeFileSync(temporary,Buffer.concat([fs.readFileSync(stub),zipped,footer]));
    if(fs.existsSync(destination))fs.copyFileSync(destination,destination+'.'+id+'.bak',fs.constants.COPYFILE_EXCL);
    fs.renameSync(temporary,destination);
    fs.writeFileSync(destination+'.sha256',crypto.createHash('sha256').update(fs.readFileSync(destination)).digest('hex')+'  Orb Farmer Portable.exe\n');
    console.log('Portable: '+destination+' ('+(fs.statSync(destination).size/1048576).toFixed(1)+' MiB, '+files.length+' files; backups excluded)');
  }finally{for(const file of [zip,stub,list])try{fs.unlinkSync(file);}catch{}}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
