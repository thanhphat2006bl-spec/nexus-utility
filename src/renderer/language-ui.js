'use strict';
window.AppLanguage=(()=>{
  const L=window.AppLanguages;
  let language='vi',observer,scheduled=false;
  const t=key=>L.t(language,key);
  function translate(){
    document.documentElement.lang=language;
    for(const el of document.querySelectorAll('[data-i18n]'))if(el.textContent!==t(el.dataset.i18n))el.textContent=t(el.dataset.i18n);
    for(const el of document.querySelectorAll('[data-i18n-placeholder]'))el.placeholder=t(el.dataset.i18nPlaceholder);
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    let node;
    while((node=walker.nextNode())){
      const parent=node.parentElement;
      if(!parent||parent.closest('.logs,.name,.uname,.qname,code,pre,script,style,[contenteditable]')||!parent.closest('button,option,label,th,h2,.section-label'))continue;
      const text=node.nodeValue.trim(),key=L.keyFor.get(text);
      if(key&&t(key)!==text)node.nodeValue=node.nodeValue.replace(text,t(key));
    }
  }
  function start(saved){
    language=L.supported(saved||'vi');
    const select=document.getElementById('app-language');
    select.replaceChildren(...Object.entries(L.names).map(([code,name])=>{const option=document.createElement('option');option.value=code;option.textContent=name;return option;}));
    select.value=language;
    select.onchange=async()=>{const before=language;language=L.supported(select.value);translate();try{await window.api.invoke('app:setSettings',{language});}catch{language=before;select.value=before;translate();}document.dispatchEvent(new CustomEvent('orb:language'));};
    translate();
    observer?.disconnect();observer=new MutationObserver(()=>{if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;translate();});});
    observer.observe(document.body,{subtree:true,childList:true,characterData:true});
  }
  return Object.freeze({start,t,translate,get language(){return language;}});
})();
