'use strict';
document.addEventListener('DOMContentLoaded',()=>{
  const $=id=>document.getElementById(id),dialog=$('account-tools-dialog');
  let session=null,epoch=0,rewards=[],status=null,actions=[],balances=[],quote=null,busy=false;
  const houses=['Chưa chọn nhà','Bravery','Brilliance','Balance'];
  const node=(tag,text,className)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(className)e.className=className;return e;};
  const message=(text,error=false)=>{const e=$('at-message');e.textContent=text||'';e.classList.toggle('error',error);};
  function lock(value){busy=value;dialog.setAttribute('aria-busy',String(value));for(const e of dialog.querySelectorAll('button[data-operation]'))e.disabled=value;renderStatus();}
  async function invoke(name,...args){const result=await window.api.invoke('accountTools:'+name,...args);if(!result?.ok)throw Error(result?.error||'Không thể hoàn tất thao tác.');return result;}
  async function operation(fn){if(busy||!session)return;const expected=epoch;lock(true);message('Đang xử lý…');try{await fn(expected);}catch(error){if(expected===epoch)message(error.message,true);}finally{if(expected===epoch)lock(false);}}
  function tab(name){for(const button of dialog.querySelectorAll('[data-at-tab]')){const selected=button.dataset.atTab===name;button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;}for(const panel of dialog.querySelectorAll('[data-at-panel]'))panel.hidden=panel.dataset.atPanel!==name;}
  function renderRewards(){
    const query=$('at-search').value.trim().toLocaleLowerCase('vi'),list=$('at-rewards-list');list.replaceChildren();
    const filtered=rewards.filter(r=>(r.name+' '+r.platform+' '+r.questId).toLocaleLowerCase('vi').includes(query));
    $('at-code-count').textContent=rewards.length+' mục';
    if(!filtered.length){const box=node('div',undefined,'at-empty');box.append(node('h3',query?'Không có mã khớp':'Mã phần thưởng của bạn sẽ lưu tại đây'),node('p',query?'Hãy tìm lại bằng tên trò chơi hoặc nền tảng.':'Đồng bộ mã từ các nhiệm vụ đã hoàn thành. Nhiệm vụ không có mã sẽ không thêm vào kho lưu trữ.'));list.append(box);return;}
    for(const reward of filtered){const row=node('article',undefined,'at-reward'),info=node('div');info.append(node('h3',reward.name),node('p',[reward.platform||'Chưa rõ nền tảng',new Date(reward.savedAt).toLocaleDateString('vi-VN')].join(' · '),'muted'));
      const code=node('code','••••-••••-••••'),show=node('button','Hiện','ghost small'),copy=node('button','Sao chép','small');show.type=copy.type='button';
      show.addEventListener('click',()=>{const visible=show.textContent==='Ẩn';code.textContent=visible?'••••-••••-••••':reward.code;show.textContent=visible?'Hiện':'Ẩn';});
      copy.addEventListener('click',()=>operation(async expected=>{await invoke('copy',session,reward.key);if(expected===epoch)message('Đã sao chép mã vào bộ nhớ tạm.');}));copy.dataset.operation='';copy.disabled=busy;
      const controls=node('div',undefined,'at-code-controls');controls.append(code,show,copy);row.append(info,controls);list.append(row);
    }
  }
  function badgeMeta(name){
    const n=String(name||'').toLocaleLowerCase('vi');
    if(n.includes('nitro'))return{ico:'💎',cls:'nitro'};
    if(n.includes('orb'))return{ico:'🔮',cls:'orb'};
    if(n.includes('bravery'))return{ico:'🟣',cls:'bravery'};
    if(n.includes('brilliance'))return{ico:'🟠',cls:'brilliance'};
    if(n.includes('balance'))return{ico:'🟢',cls:'balance'};
    if(n.includes('developer')||n.includes('geliştirici')||n.includes('nhà phát triển'))return{ico:'💻',cls:'dev'};
    if(n.includes('early')||n.includes('erken')||n.includes('sớm'))return{ico:'⭐',cls:'early'};
    if(n.includes('bug')||n.includes('hata')||n.includes('lỗi'))return{ico:'🛡️',cls:'bug'};
    if(n.includes('boost')||n.includes('takviye')||n.includes('nâng cấp'))return{ico:'🚀',cls:'boost'};
    if(n.includes('quest')||n.includes('görev')||n.includes('nhiệm vụ'))return{ico:'🎮',cls:'quest'};
    if(n.includes('staff')||n.includes('partner'))return{ico:'👑',cls:'staff'};
    return{ico:'🏅',cls:'default'};
  }
  function makeBadgeChip(badge){
    const m=badgeMeta(badge?.name);
    const el=node('span',undefined,'at-badge-label '+m.cls);
    el.title=String(badge?.name||'Huy hiệu');
    el.append(node('span',m.ico,'at-badge-ico'),node('span',String(badge?.name||'Huy hiệu')));
    return el;
  }
  function renderShowcase(summary){
    const banner=$('at-showcase-banner'),img=$('at-avatar-img'),fb=$('at-avatar-fallback'),name=$('at-display-name'),uname=$('at-username'),idPill=$('at-id-pill');
    if(!banner||!name)return;
    if(!summary){
      banner.style.backgroundImage='';banner.style.backgroundColor='';
      img.hidden=true;fb.hidden=false;fb.textContent='?';
      name.textContent='Chưa chọn tài khoản';uname.textContent='';
      idPill.hidden=true;
      $('at-hero-badges')?.replaceChildren();
      $('at-hero-chips')?.replaceChildren();
      return;
    }
    if(summary.bannerUrl){
      banner.style.backgroundImage=`linear-gradient(180deg, rgba(10,13,24,0.12) 0%, rgba(15,19,34,0.92) 100%), url('${summary.bannerUrl.replace(/'/g,'%27')}')`;
      banner.style.backgroundSize='cover';
      banner.style.backgroundPosition='center';
    }else if(summary.accentColor){
      banner.style.backgroundImage=`linear-gradient(135deg, ${summary.accentColor}cc 0%, rgba(79,70,229,0.65) 55%, rgba(14,165,233,0.45) 100%)`;
    }else{
      banner.style.backgroundImage='';
    }
    if(summary.avatarUrl){
      img.src=summary.avatarUrl;
      img.hidden=false;fb.hidden=true;
    }else{
      img.hidden=true;fb.hidden=false;
      fb.textContent=(summary.name||summary.label||'?').slice(0,1).toUpperCase();
    }
    name.textContent=summary.name||summary.label||'Tài khoản Discord';
    uname.textContent=summary.username||'';
    if(summary.discordId){
      idPill.textContent='ID: '+summary.discordId;
      idPill.dataset.copyId=summary.discordId;
      idPill.hidden=false;
    }else{
      idPill.hidden=true;
    }
  }
  function renderStatus(){
    $('at-house-current').textContent=status?houses[status.houseId]||'Không đọc được trạng thái':'Cần kết nối Discord';
    const chosen=Number($('at-house-select').value);$('at-house-review').disabled=busy||!session||!status||status.houseId===chosen||actions.some(a=>a.kind==='house'&&a.state==='pending');
    $('at-orb-balance').textContent=Number.isSafeInteger(status?.balance)?status.balance.toLocaleString('vi-VN')+' Orbs':'Không đọc được số dư';
    $('at-badge-price').textContent=status?.owned?'Đã sở hữu trên tài khoản này':Number.isSafeInteger(status?.price)?status.price.toLocaleString('vi-VN')+' Orbs':'Không xác minh được giá';
    const pending=actions.some(a=>a.kind==='redeem'&&a.state==='pending');
    $('at-badge-note').textContent=pending?'Giao dịch mua trước chưa được xác minh. Nhấn Làm mới để kiểm tra.':status?.owned?'Bạn có thể quản lý hiển thị huy hiệu trong công cụ Hồ sơ.':status?.unavailable||'Giá và số dư hiện tại sẽ được kiểm tra lại trước khi mua.';
    $('at-badge-review').disabled=busy||!session||!status||status.owned!==false||!Number.isSafeInteger(status.price)||!Number.isSafeInteger(status.balance)||status.balance<status.price||pending;
    const badges=status?.badges||[];
    const list=$('at-owned-badges');list.replaceChildren(...badges.map(makeBadgeChip));if(!list.children.length)list.append(node('p','Chưa lấy được thông tin huy hiệu.','muted'));
    const heroBadges=$('at-hero-badges');if(heroBadges){heroBadges.replaceChildren(...badges.slice(0,10).map(makeBadgeChip));if(!badges.length)heroBadges.append(node('span','Nhấn Làm mới để tải huy hiệu','at-badge-placeholder'));}
    const heroChips=$('at-hero-chips');if(heroChips){
      heroChips.replaceChildren();
      if(Number.isSafeInteger(status?.balance))heroChips.append(node('span','🔮 '+status.balance.toLocaleString('vi-VN')+' Orbs','at-stat-chip orb'));
      if(status?.houseId>0)heroChips.append(node('span','🛡️ '+houses[status.houseId],'at-stat-chip house'));
      heroChips.append(node('span','🏅 '+badges.length+' Huy hiệu','at-stat-chip'));
    }
    const history=$('at-history');history.replaceChildren(...actions.slice().sort((a,b)=>b.at-a.at).slice(0,20).map(a=>node('li',(a.kind==='house'?'HypeSquad: '+houses[a.target]:'Huy hiệu Orbs: '+a.price+' Orbs')+' · '+({confirmed:'Đã xác nhận',pending:'Đang chờ kiểm tra',rejected:'Không thành công'}[a.state]||a.state)+' · '+new Date(a.at).toLocaleString('vi-VN'))));
    if(!history.children.length)history.append(node('li','Chưa có thao tác huy hiệu nào.'));
    renderBalanceHistory();
  }
  function renderBalanceHistory(){
    const now=Date.now(),samples=balances.filter(item=>Number.isSafeInteger(item?.balance)&&item.balance>=0&&Number.isSafeInteger(item?.at)&&item.at>=now-90*86400000).slice(-400),chart=$('at-balance-chart'),summary=$('at-balance-summary');chart.replaceChildren();
    if(!samples.length){summary.textContent='Lần ghi nhận đầu tiên sẽ hiển thị tại đây sau khi làm mới số dư.';return;}
    const first=samples[0],last=samples[samples.length-1],delta=last.balance-first.balance,sign=delta>0?'+':'';
    summary.textContent=samples.length===1?last.balance.toLocaleString('vi-VN')+' Orbs · lần đầu '+new Date(last.at).toLocaleString('vi-VN'):'Biến động ròng 90 ngày: '+sign+delta.toLocaleString('vi-VN')+' Orbs · '+samples.length+' lần ghi nhận';
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 700 150');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('role','img');svg.setAttribute('aria-label','Số dư Orbs ghi nhận trong 90 ngày gần đây');
    const min=Math.min(...samples.map(item=>item.balance)),max=Math.max(...samples.map(item=>item.balance)),span=max-min||1;
    const points=samples.map(item=>({x:samples.length===1?350:20+660*(item.at-first.at)/(last.at-first.at||1),y:120-100*(item.balance-min)/span,item}));
    const polyline=document.createElementNS(svg.namespaceURI,'polyline');polyline.setAttribute('points',points.map(point=>point.x+','+point.y).join(' '));polyline.setAttribute('fill','none');polyline.setAttribute('stroke','currentColor');polyline.setAttribute('stroke-width','3');polyline.setAttribute('stroke-linecap','round');polyline.setAttribute('stroke-linejoin','round');svg.append(polyline);
    for(const point of points){const circle=document.createElementNS(svg.namespaceURI,'circle');circle.setAttribute('cx',String(point.x));circle.setAttribute('cy',String(point.y));circle.setAttribute('r',samples.length>45?'2':'4');circle.setAttribute('fill','currentColor');const title=document.createElementNS(svg.namespaceURI,'title');title.textContent=point.item.balance.toLocaleString('vi-VN')+' Orbs · '+new Date(point.item.at).toLocaleString('vi-VN');circle.append(title);svg.append(circle);}
    chart.append(svg);
  }
  async function refresh(expected){const result=await invoke('refresh',session);if(expected!==epoch)return;rewards=result.rewards;actions=result.actions;balances=result.balances||[];status=result.status||null;if(status)$('at-house-select').value=String(status.houseId);quote=null;$('at-confirm').hidden=true;renderRewards();renderStatus();$('at-connection').textContent=result.remoteAvailable?'Kết nối Discord sẵn sàng':'Kho lưu trữ cục bộ';message(result.remoteAvailable?'Đã cập nhật thông tin.':result.remoteError||'Các mã đã lưu vẫn xem được khi ngoại tuyến.',!result.remoteAvailable);}
  async function review(kind,target){await operation(async expected=>{const result=await invoke('quote',session,kind,target);if(expected!==epoch)return;quote=result.quote;
    $('at-confirm-body').textContent=quote.label+' · '+quote.accountId+'\n'+(kind==='house'?'HypeSquad: '+houses[quote.previousHouse]+' → '+houses[target]+'\nKhông tốn Orbs.':'Sẽ mua huy hiệu Orbs.\nGiá: '+quote.price+' Orbs · Số dư: '+quote.balance+' Orbs\nCòn lại sau giao dịch: '+(quote.balance-quote.price)+' Orbs');
    $('at-confirm').hidden=false;$('at-confirm-commit').textContent=kind==='house'?'Áp dụng lựa chọn':'Chi '+quote.price+' Orbs';message('Kiểm tra kỹ tài khoản và thao tác đã chọn.');$('at-confirm-commit').focus();});}
  $('at-id-pill')?.addEventListener('click',()=>{
    const uid=$('at-id-pill').dataset.copyId;
    if(!uid)return;
    window.api.invoke('app:copyText',uid).then(()=>message('Đã sao chép ID người dùng: '+uid)).catch(()=>{});
  });
  $('btn-account-tools').addEventListener('click',async()=>{
    const id=window.getActiveOrbAccount?.();if(!id){session=null;status=null;rewards=[];actions=[];$('at-account').textContent='Chưa chọn tài khoản';renderShowcase(null);renderRewards();renderStatus();dialog.showModal();message('Hãy chọn một tài khoản ở menu bên trái trước.',true);return;}
    renderShowcase(window.orbAccountSummary?.(id)||null);
    const expected=++epoch;quote=null;status=null;rewards=[];actions=[];balances=[];session=null;busy=true;lock(true);renderRewards();$('at-confirm').hidden=true;$('at-search').value='';tab('rewards');$('at-account').textContent='Đang tải tài khoản…';message('Đang mở kho lưu trữ…');if(!dialog.open)dialog.showModal();
    try{const opened=await invoke('open',id);if(expected!==epoch||window.getActiveOrbAccount?.()!==id){await window.api.invoke('accountTools:close',opened.session);return;}session=opened.session;rewards=opened.rewards;$('at-account').textContent=opened.label+' · '+opened.accountId;renderShowcase(window.orbAccountSummary?.(id)||{discordId:opened.accountId,label:opened.label,name:opened.label});renderRewards();await refresh(expected);}catch(error){if(expected===epoch)message(error.message,true);}finally{if(expected===epoch)lock(false);}
  });
  dialog.addEventListener('close',()=>{const previous=session;epoch++;session=null;quote=null;status=null;rewards=[];actions=[];balances=[];$('at-rewards-list').replaceChildren();$('at-confirm').hidden=true;$('at-account').textContent='';renderStatus();if(previous)window.api.invoke('accountTools:close',previous).catch(()=>{});});
  $('at-close').addEventListener('click',()=>dialog.close());
  for(const button of dialog.querySelectorAll('[data-at-tab]')){button.addEventListener('click',()=>tab(button.dataset.atTab));button.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();const tabs=[...dialog.querySelectorAll('[data-at-tab]')],index=tabs.indexOf(button),next=tabs[(index+(e.key==='ArrowRight'?1:tabs.length-1))%tabs.length];tab(next.dataset.atTab);next.focus();});}
  $('at-search').addEventListener('input',renderRewards);$('at-house-select').addEventListener('change',()=>{quote=null;$('at-confirm').hidden=true;renderStatus();});
  $('at-refresh').addEventListener('click',()=>operation(refresh));
  $('at-sync').addEventListener('click',()=>operation(async expected=>{const result=await invoke('sync',session);if(expected!==epoch)return;rewards=result.rewards;renderRewards();message('Đã lưu '+result.saved+' mã · '+result.withoutCode+' nhiệm vụ không có mã.'+(result.warnings?.length?' '+result.warnings.join(' '):'')+(result.remaining?' Hãy đồng bộ lại cho các nhiệm vụ còn lại.':''),!!result.warnings?.length);}));
  $('at-house-review').addEventListener('click',()=>review('house',Number($('at-house-select').value)));
  $('at-badge-review').addEventListener('click',()=>review('redeem'));
  $('at-confirm-cancel').addEventListener('click',()=>{quote=null;$('at-confirm').hidden=true;message('Đã hủy thao tác.');});
  $('at-confirm-commit').addEventListener('click',()=>operation(async expected=>{const selected=quote;quote=null;$('at-confirm').hidden=true;if(!selected)throw Error('Hãy kiểm tra lại thao tác.');const result=await invoke('commit',session,selected.id);if(expected!==epoch)return;await refresh(expected);if(expected===epoch)message(result.message,!result.confirmed);}));
});
