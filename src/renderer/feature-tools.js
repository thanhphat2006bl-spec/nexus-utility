'use strict';
document.addEventListener('DOMContentLoaded',()=>{
  const t=key=>window.AppLanguage.t(key);
  const dialog=document.getElementById('health-dialog'),results=document.getElementById('health-results');
  let accountId=null,busy=false,epoch=0;
  document.getElementById('btn-health-check').addEventListener('click',async()=>{
    if(busy)return;busy=true;epoch++;accountId=window.getActiveOrbAccount?.()||null;
    results.textContent=t('checking');if(!dialog.open)dialog.showModal();
    const repair=document.getElementById('health-repair');repair.disabled=true;
    try{
      const report=await window.api.invoke('app:diagnostics',accountId);
      results.replaceChildren(...report.checks.map(check=>{const row=document.createElement('div');row.className='health-row '+(check.ok?'pass':'fail');
        const name=document.createElement('strong');name.textContent=(check.ok?'✓ ':'! ')+t(check.key);const detail=document.createElement('span');detail.textContent=check.detail;row.append(name,detail);return row;}));
      repair.disabled=!accountId;
    }catch{results.textContent='Không thể hoàn tất kiểm tra kết nối. Vui lòng thử lại.';}
    finally{busy=false;}
  });
  document.getElementById('health-repair').addEventListener('click',async event=>{
    if(!accountId)return;const button=event.currentTarget,selected=accountId,session=epoch;button.disabled=true;
    try{const result=await window.api.invoke('instance:repair',selected);if(epoch!==session||accountId!==selected)return;if(result?.ok)dialog.close();else results.textContent=result?.error||'Không thể khởi động lại tài khoản này.';}
    catch{if(epoch===session)results.textContent='Không thể khởi động lại tài khoản này.';}finally{if(epoch===session)button.disabled=false;}
  });
  document.addEventListener('orb:run-summary',event=>{
    const data=event.detail,summary=document.getElementById('run-summary-dialog');
    if(!data||summary.open)return;
    document.getElementById('run-summary-body').textContent=`${t('completed')}: ${data.completed||0} · ${t('manual')}: ${data.manual||0} · ${t('skipped')}: ${data.skipped||0}`;
    summary.showModal();
  });
});
