const test=require('node:test'),assert=require('node:assert/strict');
const Logs=require('../src/shared/logTools'),Languages=require('../src/shared/languages');
const {startupDiagnostics}=require('../src/main/startupDiagnostics');

test('log filters separate severity and search without interpreting markup',()=>{
  const lines=[{m:'Görev tamamlandı',count:3},{m:'Bağlantı hatası'},{m:'Uyarı: captcha bekleniyor'},{m:'<script>hello</script>'}];
  assert.equal(Logs.filter(lines,{level:'success'}).length,1);
  assert.equal(Logs.filter(lines,{level:'error'}).length,1);
  assert.equal(Logs.filter(lines,{level:'warn',search:'captcha'}).length,1);
  assert.equal(Logs.filter(lines,{search:'hello'})[0].m,'hello');
  assert.equal(lines[0].m,'Görev tamamlandı');
});
test('all eleven languages have every core control and unknown locales fall back to English',()=>{
  assert.equal(Object.keys(Languages.names).length,11);
  for(const language of Object.keys(Languages.names))for(const key of Languages.keys)assert.equal(typeof Languages.dictionaries[language][key],'string',language+':'+key);
  assert.equal(Languages.supported('vi-VN'),'vi');assert.equal(Languages.supported('tr-TR'),'tr');assert.equal(Languages.supported('xx-XX'),'en');
  assert.equal(Languages.t('vi','skip'),'Bỏ qua nhiệm vụ');assert.equal(Languages.t('en','skip'),'Skip quest');assert.equal(Languages.t('tr','skip'),'Görevi atla');
});
test('diagnostics probe cleans up only its own file and never stops a process',async()=>{
  const files=new Set(),operations=[];
  const disk={existsSync:()=>true,mkdirSync(){},writeFileSync(file,body,options){assert.equal(options.flag,'wx');files.add(file);operations.push(file);},unlinkSync:file=>files.delete(file)};
  const result=await startupDiagnostics({directory:'fixture',executable:'Discord.exe',attached:true,disk,fetcher:async()=>({ok:true})});
  assert.equal(result.ok,true);assert.equal(result.checks.length,4);assert.equal(files.size,0);assert.equal(operations.length,1);
});
test('diagnostics report inaccessible storage and network as failures',async()=>{
  const disk={existsSync:()=>false,mkdirSync(){throw Error('EACCES');},unlinkSync(){throw Error('No temporary file was created');}};
  const result=await startupDiagnostics({directory:'fixture',attached:true,disk,fetcher:async()=>{throw Error('offline');}});
  assert.equal(result.ok,false);assert.equal(result.checks.filter(c=>!c.ok).length,3);
});
