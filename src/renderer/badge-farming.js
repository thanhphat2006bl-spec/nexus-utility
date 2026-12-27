'use strict';
window.BadgeFarming=(()=>{
 const D=window.BadgeDefinitions,P=window.BadgeProgress,order=['variety','time'];
 const star='assets/badges/account-age-primordial.png';
 let cardId=0;
 function make(tag,cls,text){const n=document.createElement(tag);n.className=cls||'';if(text)n.textContent=text;return n;}
 function setCollapsed(host,collapsed,notify=false){
  host.dataset.collapsed=String(!!collapsed);host.classList.toggle('is-collapsed',!!collapsed);
  const body=host.querySelector('.badge-progress-section');if(body)body.hidden=!!collapsed;
  const button=host.querySelector('.badge-collapse'),heading=host.querySelector('.workspace-heading');
  for(const node of [button,heading])if(node){node.setAttribute('aria-expanded',String(!collapsed));node.setAttribute('aria-controls',host.id+'-progress');}
  if(button){button.title=(collapsed?'Mở rộng':'Thu gọn')+' Cày huy hiệu';button.setAttribute('aria-label',button.title);}
  if(notify)host.dispatchEvent(new CustomEvent('badge-collapse',{bubbles:true,detail:{collapsed:!!collapsed}}));
 }
 const notes={
  off:'Đang tắt',starting:'Đang khởi động…',stopping:'Đang dừng…',connecting:'Đang mở tài khoản Discord này…',
  reconnecting:'Phiên tạm gián đoạn ngắn. Quá trình cày sẽ tự động tiếp tục.',
  login:'Đăng nhập tài khoản Discord này để bắt đầu cày huy hiệu.',
  'other-profile':'Tài khoản Discord này đang cày huy hiệu ở một hồ sơ cục bộ khác.',
  'connection-error':'Không thể kết nối Discord. Nhấn Khởi động lại để thử lại.',
  licence:'Tài khoản này cần giấy phép hợp lệ trước khi bắt đầu cày huy hiệu.',complete:'Đã đạt cấp huy hiệu cao nhất.',
  time:'Đang chuyển sang Thời gian chơi…',variety:'Sau khi xong Đa dạng trò chơi, Thời gian chơi sẽ tiếp tục.',
  interrupted:'Không thể xác minh phiên trước đó. Hãy khởi động lại tài khoản để kết nối an toàn.',
  unavailable:'Ghi nhận hoạt động Discord hiện không khả dụng.',
  ack:'Discord không xác nhận hoạt động này. Hãy khởi động lại tài khoản để kết nối lại.',
  refused:'Discord đã từ chối hoạt động này. Cày huy hiệu đã tạm dừng.',
  running:'Đang ghi nhận liên tục các trò chơi khác nhau…',pending:'Đã ghi nhận 100 trò chơi khác nhau. Discord có thể cấp huy hiệu sau vài ngày.',
  offline:'Đa dạng trò chơi sẽ bắt đầu khi tài khoản sẵn sàng.',quests:'Đa dạng trò chơi sẽ chờ các nhiệm vụ của bạn hoàn tất.',
  games:'Đa dạng trò chơi sẽ chờ bạn chơi xong.',personalization:'Để bắt đầu, hãy bật “Dùng dữ liệu để cá nhân hóa trải nghiệm Discord của tôi” trong cài đặt Discord.',
  analytics:'Không thể áp dụng phân tích hoạt động Discord cho hồ sơ này.',
  'analytics-applying':'Đang áp dụng phân tích hoạt động Discord cho hồ sơ này…',
  'analytics-reload':'Đang chờ áp dụng phân tích hoạt động Discord.',
  'analytics-idle':'Phân tích hoạt động Discord sẽ được áp dụng khi ứng dụng riêng này ở trạng thái rảnh.',
  'analytics-restart':'Khởi động lại ứng dụng Discord này để hoàn tất phân tích hoạt động.',
  'analytics-sync':'Tắt đồng bộ Equicord trên hồ sơ này để áp dụng riêng cài đặt phân tích.',
  call:'Đa dạng trò chơi sẽ chờ bạn rời khỏi cuộc gọi Discord.',
  protection:'Đa dạng trò chơi đang chờ lớp bảo vệ yêu cầu Discord.',read:'Tiến độ Discord tạm thời không khả dụng.',
  catalog:'Hiện Discord không cung cấp trò chơi mới phù hợp.',busy:'Một phiên huy hiệu khác đang hoạt động.',
  storage:'Không thể đọc hoặc lưu lịch sử huy hiệu. Đã tạm dừng cày.',platform:'Nền tảng này không hỗ trợ cày huy hiệu.',
 };
 function toggle(def,{available=false,enabled=false}={},onChange){
  const label=make('label','switch badge-toggle'),input=document.createElement('input');
  input.type='checkbox';input.disabled=!available;input.checked=enabled;
  input.setAttribute('aria-label','Tự động cày huy hiệu '+def.label);
  if(!available)input.title=def.kind==='variety'?'Khả dụng trên nền tảng Windows và Linux':'Không hỗ trợ cày cho huy hiệu này';
  if(available&&onChange)input.addEventListener('change',async()=>{
   input.disabled=true;
   if(!await onChange(input.checked))input.checked=!input.checked;
   input.disabled=false;
  });
  label.append(input,make('span','track'));return label;
 }
 function render(host,snapshot={}){
  const key=JSON.stringify(snapshot);if(host.dataset.badgeState===key)return;host.dataset.badgeState=key;
  host.replaceChildren();
  const header=make('header','workspace-header'),heading=make('div','workspace-heading');
  heading.setAttribute('role','button');heading.tabIndex=0;heading.setAttribute('aria-label','Cày huy hiệu');
  const iconFrame=make('span','workspace-heading-icon'),icon=make('img');icon.src=star;icon.alt='';iconFrame.append(icon);
  const title=make('div');title.append(make('h2','','Cày huy hiệu'),make('p','','Theo dõi tiến độ huy hiệu Discord của bạn.'));
  heading.append(iconFrame,title);
  const actions=make('div','workspace-header-actions'),settings=make('button','ghost icon small badge-settings');
  settings.type='button';settings.title='Cài đặt cày huy hiệu';settings.setAttribute('aria-label','Cài đặt cày huy hiệu');settings.innerHTML='<i class="i-gear" aria-hidden="true"></i>';
  settings.addEventListener('click',()=>host.dispatchEvent(new CustomEvent('badge-settings',{bubbles:true})));
  const collapse=make('button','ghost icon small badge-collapse');collapse.type='button';
  collapse.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  collapse.addEventListener('click',()=>setCollapsed(host,host.dataset.collapsed!=='true',true));
  actions.append(settings,collapse);header.append(heading,actions);host.append(header);
  const body=make('div','workspace-section badge-progress-section');body.id=host.id+'-progress';host.append(body);
  const defs=order.map(k=>D.find(d=>d.kind===k)).sort((a,b)=>Number(P.project(a,snapshot[a.kind]).complete)-Number(P.project(b,snapshot[b.kind]).complete));
  for(const def of defs){const s=P.project(def,snapshot[def.kind]),row=make('div','badge-progress-row'+(s.complete?' complete':''));row.style.setProperty('--badge-color',s.color);row.style.setProperty('--badge-gradient-start',s.gradient[0]);row.style.setProperty('--badge-gradient-end',s.gradient[1]);
   const left=make('img','badge-level'+(!s.owned?' unowned':''));left.src=(s.owned||def.tiers[0]).icon;left.alt=s.owned?s.owned.name:'Chưa có huy hiệu';left.title=left.alt;
   const center=make('div','badge-progress-body'),line=make('div','badge-progress-label');line.append(make('b','',def.label));if(s.pending&&!s.complete)line.append(make('span','badge-pending','+'+P.count(s.pending,def.unit)+' đang chờ'));if(s.complete)line.append(make('span','badge-complete-label','Hoàn thành'));center.append(line);
   const bar=make('div','badge-progress-track');bar.setAttribute('role','progressbar');bar.setAttribute('aria-label','Tiến độ đã ghi nhận của '+def.label);bar.setAttribute('aria-valuemin',String(s.floor));bar.setAttribute('aria-valuemax',String(s.goal));if(s.known)bar.setAttribute('aria-valuenow',String(Math.max(s.floor,Math.min(s.goal,s.actual))));bar.setAttribute('aria-valuetext',s.known?'Đã ghi nhận '+P.count(s.actual,def.unit)+'; đang chờ '+P.count(s.pending,def.unit):'Chưa tải tiến độ Discord');
   const expected=make('span','badge-progress-expected'),confirmed=make('span','badge-progress-registered');expected.style.width=s.expectedPercent+'%';confirmed.style.width=s.registeredPercent+'%';bar.append(expected,confirmed);center.append(bar);
   const detail=make('div','badge-progress-detail');
   const earned=s.complete?s.goal:Math.max(0,(s.actual||0)-s.floor),needed=s.complete?s.goal:s.goal-s.floor;
   detail.title=s.known?'Tổng đã ghi nhận '+P.count(s.actual,def.unit)+'; đạt '+P.count(s.goal,def.unit)+' để mở huy hiệu '+s.target.name:'';
   detail.append(make('span','',s.known?P.count(earned,def.unit)+' / '+P.count(needed,def.unit):'Chưa tải tiến độ Discord'),make('span','',s.complete?'Cấp cao nhất':s.known?'Còn '+P.count(s.remaining,def.unit):'—'));center.append(detail);
   const right=make('img','badge-level');right.src=s.target.icon;right.alt=s.target.name;right.title=s.target.name;
   const options=snapshot[def.kind];
   const switchControl=toggle(def,options,async enabled=>def.kind==='time'?host.setTime?.(enabled):host.setVariety?.(enabled));
   let message=notes[options?.reason]|| (options?.reason?'Cày huy hiệu đã tạm dừng vì Discord không xác minh được phiên này.':'');
   if(def.kind==='time'){
    message=message.replaceAll('Đa dạng trò chơi','Thời gian chơi');
    if(options?.reason==='variety')message=notes.variety;
    if(options?.reason==='running')message='Đang ghi nhận thời gian chơi…';
   }
   if(!options?.available)message='Không khả dụng trên nền tảng này.';
   const feedback=make('p','badge-progress-note',message);feedback.setAttribute('role','status');center.append(feedback);
   row.append(left,center,right,switchControl);body.append(row);
  }
  body.append(make('p','badge-progress-note','Vùng màu xám là tiến độ dự kiến. Vùng có màu là tiến độ đã được Discord xác nhận. Bật cày huy hiệu sẽ cho phép phân tích hoạt động Discord trên hồ sơ này.'));
  setCollapsed(host,host.dataset.collapsed!=='false');
 }
 function create(){
  const host=make('section','workspace-surface badge-farming');host.id='badge-farming-'+(++cardId);host.dataset.collapsed='true';host.setAttribute('aria-label','Cày huy hiệu');
  host.addEventListener('click',event=>{
   if(event.target.closest('button,input,label,a,[role="switch"]'))return;
   if(host.dataset.collapsed==='true')setCollapsed(host,false,true);
   else if(event.target.closest('.workspace-heading'))setCollapsed(host,true,true);
  });
  host.addEventListener('keydown',event=>{
   if(event.target.matches('.workspace-heading')&&['Enter',' '].includes(event.key)){event.preventDefault();setCollapsed(host,host.dataset.collapsed!=='true',true);}
  });
  render(host);return host;
 }
 function settings(host,{available=false,enabled=false,override=null,account=false,onChange,timeEnabled=false,timeOverride=null,onTimeChange}={}){
  host.replaceChildren();
  host.append(make('p','badge-settings-intro',account?'Hồ sơ này có thể dùng cài đặt mặc định hoặc tùy chỉnh riêng. Nhiệm vụ và trò chơi thực tế luôn được ưu tiên.':'Đặt mặc định cho các hồ sơ chưa có cài đặt riêng. Đa dạng trò chơi yêu cầu bật cá nhân hóa Discord.'));
  if(available)host.append(make('p','badge-progress-note','Bật cày huy hiệu sẽ cho phép phân tích hoạt động Discord trên hồ sơ riêng này. Ngay cả khi dừng cày, mục phân tích vẫn giữ nguyên.'));
  for(const kind of order){
   const def=D.find(d=>d.kind===kind),row=make('div','badge-settings-row');
   const isTime=kind==='time',change=isTime?onTimeChange:onChange;
   row.append(make('div','',def.label),toggle(def,{available,enabled:isTime?timeEnabled:enabled},change));host.append(row);
   if(available&&account&&(isTime?timeOverride:override)!==null){
    const reset=make('button','ghost small','Dùng mặc định');reset.type='button';reset.setAttribute('aria-label','Dùng mặc định cho '+def.label);
    reset.addEventListener('click',async()=>{reset.disabled=true;await change(null);reset.disabled=false;});row.append(reset);
   }
  }
  host.append(make('p','badge-progress-note',available?'Đa dạng trò chơi sẽ ghi nhận 100 trò chơi khác nhau mà không cần chờ cấp huy hiệu. Sau đó Thời gian chơi sẽ tiếp tục khi tài khoản này còn kết nối.':'Nền tảng này không hỗ trợ cày huy hiệu.'));
 }
 return Object.freeze({create,render,settings,setCollapsed,star});
})();
