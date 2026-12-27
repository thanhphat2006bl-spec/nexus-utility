"use strict";

window.OneTimeNotices = class OneTimeNotices {
  constructor({ definitions, read, dismiss, onError }) {
    this.definitions = definitions;
    this.read = read;
    this.saveDismissal = dismiss;
    this.onError = onError;
    this.dismissed = new Set();
    this.ready = false;
    this.current = null;
    this.card = document.createElement("aside");
    this.card.className = "feature-notice";
    this.card.hidden = true;
    this.card.setAttribute("role", "status");
    this.card.setAttribute("aria-live", "polite");
    this.card.innerHTML = '<button type="button" class="feature-notice-close" aria-label="Đóng thông báo"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button><h3></h3><p></p>';
    document.body.appendChild(this.card);
    this.card.querySelector("button").addEventListener("click", () => this.dismissCurrent());
    this.reposition = this.reposition.bind(this);
    window.addEventListener("resize", this.reposition);
    window.addEventListener("scroll", this.reposition, true);
    this.resize = new ResizeObserver(this.reposition);
    this.resize.observe(this.card);
    this.dialogs = new MutationObserver(this.reposition);
    this.dialogs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
  }

  async start() {
    try {
      const saved = await this.read();
      if (!Array.isArray(saved)) return;
      this.dismissed = new Set(saved);
      this.ready = true;
      this.reposition();
    } catch { /* Başarısız geçmiş okuması uygulama başlangıcını kesintiye uğratmamalıdır. */ }
  }

  async dismissCurrent() {
    const notice = this.current;
    if (!notice) return;
    this.dismissed.add(notice.id);
    this.current = null;
    this.reposition();
    try {
      const result = await this.saveDismissal(notice.id);
      if (!result?.ok) throw new Error("notice-save");
    } catch {
      this.onError?.("Đã đóng thông báo này nhưng không thể lưu trạng thái đã đóng.");
    }
  }

  dismissFor(anchor) {
    if (this.current?.anchor === anchor) this.dismissCurrent();
  }

  reposition() {
    if (!this.ready) return;
    const notice = this.definitions.find(item => !this.dismissed.has(item.id) && document.querySelector(item.anchor)?.getClientRects().length);
    if (!notice || document.querySelector("dialog[open]")) {
      this.card.hidden = true;
      return;
    }
    const target = document.querySelector(notice.anchor);
    if (this.current !== notice || this.target !== target) {
      this.resize.disconnect();
      this.resize.observe(this.card);
      this.resize.observe(target);
      this.current = notice;
      this.target = target;
      this.card.dataset.noticeId = notice.id;
      this.card.querySelector("h3").textContent = notice.title;
      this.card.querySelector("p").textContent = notice.description;
    }
    const anchor = target.getBoundingClientRect();
    if(anchor.bottom<=0||anchor.top>=innerHeight||anchor.right<=0||anchor.left>=innerWidth){this.card.hidden=true;return;}
    const gap = 12;
    const margin = 12;
    let placement = notice.placement || "top";

    const available=anchor.left-gap-margin;
    if(placement==='left'&&available<180)placement='bottom';
    this.card.style.width=placement==='left'?Math.min(304,available)+'px':'';
    this.card.dataset.placement=placement;
    this.card.hidden = false;
    const box = this.card.getBoundingClientRect();
    let left = anchor.left;
    let top = anchor.top - box.height - gap;
    if (placement === "bottom") top = anchor.bottom + gap;
    if (placement === "left") { left = anchor.left - box.width - gap; top = anchor.top + anchor.height/2 - box.height/2; }
    if (placement === "right") { left = anchor.right + gap; top = anchor.top; }
    left = Math.max(margin, Math.min(left, innerWidth - box.width - margin));
    top = Math.max(margin, Math.min(top, innerHeight - box.height - margin));
    this.card.style.left = left + "px";
    this.card.style.top = top + "px";
    this.card.dataset.placement = placement;
    this.card.style.setProperty("--notice-pointer", Math.max(18, Math.min(anchor.left + anchor.width / 2 - left, box.width - 18)) + "px");
    this.card.style.setProperty("--notice-pointer-y", Math.max(18, Math.min(anchor.top + anchor.height/2 - top, box.height-18)) + "px");
  }
};
