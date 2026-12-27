(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.LogTools=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
  function level(text){
    if(/error|failed|failure|hata|başarısız|redded|lỗi|thất bại|từ chối|❌/i.test(text))return 'error';
    if(/warn|wait|paused|bekle|uyarı|doğrulanamadı|captcha|⚠|atlandı|skipped|cảnh báo|đang chờ|tạm dừng|bỏ qua|không xác nhận/i.test(text))return 'warn';
    if(/confirmed|completed|success|doğrulandı|tamamlandı|başarıyla|xác nhận|hoàn thành|thành công|✅/i.test(text))return 'success';
    return 'info';
  }
  function normalize(line){const m=String(line?.m??'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,2000);return {...line,m,level:['info','success','warn','error'].includes(line?.level)?line.level:level(m)};}
  function filter(lines,{level:chosen='all',search=''}={}){const query=String(search).toLocaleLowerCase();return (lines||[]).map(normalize).filter(l=>(chosen==='all'||l.level===chosen)&&(!query||l.m.toLocaleLowerCase().includes(query)));}
  return Object.freeze({level,normalize,filter});
});
