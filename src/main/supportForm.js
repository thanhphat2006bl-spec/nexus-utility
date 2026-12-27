

async function useSupportFriendForm(config, readSession, timing = {}, readRelationship = () => null) {
  const { username, note, userId, requestId, replacePending, recipientId } = config;
  if (typeof note !== 'string' || !note.trim() || note.length > 120) return { unavailable: true };
  const initial = readSession();
  if (!initial?.token || initial.userId !== userId) return { sessionChanged: true };
  const attempts = window.__orbSupportNotes || (window.__orbSupportNotes = Object.create(null));
  if (attempts[requestId]) return attempts[requestId].promise;
  if (Object.keys(attempts).length >= 256) return { unavailable: true };
  const controller = new AbortController();
  const entry = { controller, verification: false, clicked: false, cancelClicked: false, cancelled: false, stage: 'initial' };
  attempts[requestId] = entry;
  const changed = () => {
    const current = readSession();
    return !current || current.userId !== userId || current.token !== initial.token;
  };
  const visible = el => !!el?.isConnected && !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const all = (root, selector) => Array.from(root.querySelectorAll(selector)).filter(visible);

  const fibers = el => {
    const key = Object.keys(el).find(name => name.startsWith('__reactFiber$'));
    const result = []; let fiber = key && el[key];
    for (let depth = 0; fiber && depth < 8; depth++, fiber = fiber.return) result.push(fiber);
    return result;
  };
  let reason = 'unknown-form-state';
  const findTab = (id, legacyKey, fallback) => {
    const tabs = all(document, '[role="tab"]');
    const identified = tabs.filter(el => el.getAttribute('data-item-id') === id || fibers(el).some(fiber => fiber.memoizedProps?.id === id));
    if (identified.length) {
      if (identified.length !== 1) reason = 'ambiguous-native-tab';
      return identified.length === 1 ? identified[0] : null;
    }
    let label = fallback;
    try { label = (window.Vencord || window.Equicord)?.Webpack?.Common?.i18n?.Messages?.[legacyKey] || label; } catch {}
    const nativeIds = new Set(['ADD_FRIEND', 'PENDING', 'ONLINE', 'ALL', 'SUGGESTIONS', 'BLOCKED']);
    const matches = tabs.filter(el => {
      const knownIds = [el.getAttribute('data-item-id'), ...fibers(el).map(fiber => fiber.memoizedProps?.id)].filter(value => nativeIds.has(value));
      return !knownIds.some(value => value !== id) && (el.getAttribute('aria-label') || el.textContent).trim() === label;
    });
    reason = matches.length > 1 ? 'ambiguous-native-tab' : 'native-tab-not-found';
    return matches.length === 1 ? matches[0] : null;
  };
  const formFor = () => {
    const inputs = all(document, 'input[name="add-friend"]');
    return inputs.length === 1 ? inputs[0].closest('form') : null;
  };
  const pause = () => new Promise(resolve => setTimeout(resolve, timing.pollMs || 100));
  const check = () => {
    if (controller.signal.aborted) throw new Error('cancelled');
    if (changed()) throw new Error('session-changed');
  };
  const waitFor = async (fn, ms) => {
    const end = Date.now() + ms;
    do { check(); const value = fn(); if (value) return value; await pause(); } while (Date.now() < end);
    return null;
  };
  const text = (root, selector) => all(root, selector).map(el => el.textContent.trim()).filter(Boolean).join(' ');
  const fill = (el, value) => {
    const prototype = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    if (!setter) throw new Error('unsupported-input');
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const unavailable = () => ({ unavailable: true, cancelled: entry.cancelled, stage: entry.stage, reason });
  const formWaitMs = timing.formWaitMs || (replacePending ? 5000 : 15000);
  const openForm = async () => {
    let form = formFor();
    if (form) return form;
    if (all(document, '[role="dialog"]').length) { reason = 'native-dialog-open'; return null; }
    window.__qomClaimFilter?.stop();
    window.__qomChrome?.stop('contact friend form');
    const tab = () => findTab('ADD_FRIEND', 'ADD_FRIEND', 'Add Friend');
    let add = tab();
    if (!add && reason === 'ambiguous-native-tab') return null;
    if (!add) {
      const home = all(document, 'a[href="/channels/@me"]');
      if (home.length !== 1) { reason = 'friends-home-not-unique'; return null; }
      check(); home[0].click();
      add = await waitFor(tab, formWaitMs);
    }
    if (!add) return null;
    check(); add.click();
    const opened = await waitFor(formFor, formWaitMs);
    if (!opened) reason = 'native-form-not-found';
    return opened;
  };
  const usableForm = form => {
    if (!form) return false;
    if (!visible(form)) { reason = 'native-form-not-found'; return false; }
    const inputs = all(form, 'input[name="add-friend"]'), notes = all(form, 'textarea[maxlength="120"]'), buttons = all(form, 'button[type="submit"]');
    if (inputs.length !== 1 || notes.length !== 1 || buttons.length !== 1) { reason = notes.length === 0 ? 'note-field-missing' : 'native-controls-not-unique'; return false; }
    if (inputs[0].value || notes[0].value) { reason = 'native-draft-present'; return false; }
    if (inputs[0].disabled || inputs[0].readOnly || notes[0].disabled || notes[0].readOnly) { reason = 'native-fields-disabled'; return false; }
    if (text(form, '[role="status"], [role="alert"]')) { reason = 'native-status-present'; return false; }
    return true;
  };
  const pendingTab = () => findTab('PENDING', 'FRIENDS_PENDING', 'Pending');
  const supportRow = () => {
    const candidates = all(document, '[class*="peopleListItem"], [data-list-item-id]');
    const matches = candidates.filter(row => {

      const id = row.getAttribute('data-list-item-id');
      if (id && (id === recipientId || id.endsWith('___' + recipientId))) return true;
      const key = Object.keys(row).find(name => name.startsWith('__reactFiber$'));
      let fiber = key && row[key];
      for (let depth = 0; fiber && depth < 10; depth++, fiber = fiber.return) {
        const user = fiber.memoizedProps?.user;
        if (user) return String(user.id) === recipientId && user.username === username;
      }
      return false;
    });

    const rows = matches.filter(row => !matches.some(parent => parent !== row && parent.contains(row)));
    return rows.length === 1 ? rows[0] : null;
  };
  const cancelButton = row => {
    const labels = new Set(['Cancel', 'Cancel Request', 'Cancel Friend Request']);
    try {
      const messages = (window.Vencord || window.Equicord)?.Webpack?.Common?.i18n?.Messages;
      for (const key of ['CANCEL', 'FRIENDS_CANCEL_REQUEST', 'CANCEL_FRIEND_REQUEST']) if (typeof messages?.[key] === 'string') labels.add(messages[key]);
    } catch {}
    const buttons = all(row, 'button, [role="button"]').filter(el => {
      for (const fiber of fibers(el)) {
        const props = fiber.memoizedProps, types = fiber.type?.ActionTypes;
        if (props?.actionType !== undefined && types?.DENY !== undefined) {
          return props.actionType === types.DENY && typeof props.onClick === 'function';
        }
      }
      const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent).trim();
      if (labels.has(label)) return true;

      const key = Object.keys(el).find(name => name.startsWith('__reactFiber$'));
      let fiber = key && el[key];
      for (let depth = 0; fiber && depth < 8; depth++, fiber = fiber.return) {
        const props = fiber.memoizedProps;
        if (typeof props?.tooltip === 'string') return labels.has(props.tooltip) && typeof props.onClick === 'function';
      }
      return false;
    });
    return buttons.length === 1 ? buttons[0] : null;
  };
  entry.promise = (async () => {
    try {
      check();
      if (replacePending) {
        entry.stage = 'relationship';
        reason = 'outgoing-relationship-not-confirmed';
        if (!/^\d+$/.test(recipientId || '') || readRelationship() !== 4 || all(document, '[role="dialog"]').length) return unavailable();

        entry.stage = 'note-form';
        const preview = await openForm();
        if (preview) {
          const inputs = all(preview, 'input[name="add-friend"]'), notes = all(preview, 'textarea[maxlength="120"]');

          if (inputs.length === 1 && notes.length === 1 && !inputs[0].value && !notes[0].value && text(preview, '[role="status"]').includes(username) && !text(preview, '[role="alert"]')) {
            check(); fill(inputs[0], '');
            await waitFor(() => usableForm(preview), formWaitMs);
          }
        }
        if (!usableForm(preview)) return unavailable();
        window.__qomClaimFilter?.stop();
        window.__qomChrome?.stop('contact edit request');
        entry.stage = 'pending-tab';
        let pending = pendingTab();
        if (!pending && reason === 'ambiguous-native-tab') return unavailable();
        if (!pending) {
          const home = all(document, 'a[href="/channels/@me"]');
          if (home.length !== 1) return unavailable();
          check(); home[0].click();
          pending = await waitFor(pendingTab, formWaitMs);
        }
        if (!pending) return unavailable();
        check(); pending.click();
        entry.stage = 'pending-row';
        reason = 'recipient-row-not-unique';
        const row = await waitFor(supportRow, formWaitMs);
        if (!row) return unavailable();
        entry.stage = 'cancel-control';
        reason = 'cancel-control-not-unique-or-disabled';
        const button = cancelButton(row);
        if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return unavailable();
        check();
        if (readRelationship() !== 4 || supportRow() !== row || cancelButton(row) !== button || all(document, '[role="dialog"]').length) return unavailable();
        entry.stage = 'cancel-confirmation';
        entry.cancelClicked = true;
        button.click();

        const removed = await waitFor(() => readRelationship() === 0, timing.cancelWaitMs || 10000);
        if (!removed) return { uncertain: true, needsAttention: true };
        entry.cancelled = true;
      }
      entry.stage = 'message-form';
      const form = await openForm();
      if (!form || !visible(form)) return unavailable();
      const inputs = all(form, 'input[name="add-friend"]');
      const notes = all(form, 'textarea[maxlength="120"]');
      const buttons = all(form, 'button[type="submit"]');

      if (inputs.length !== 1 || notes.length !== 1 || buttons.length !== 1) {
        reason = notes.length === 0 ? 'note-field-missing' : 'native-controls-not-unique'; return unavailable();
      }
      const input = inputs[0], textarea = notes[0], button = buttons[0];
      if (input.value || textarea.value) { reason = 'native-draft-present'; return unavailable(); }
      if (text(form, '[role="status"], [role="alert"]')) { reason = 'native-status-present'; return unavailable(); }
      if (textarea.disabled || textarea.readOnly || input.disabled || input.readOnly) { reason = 'native-fields-disabled'; return unavailable(); }
      entry.stage = 'fill-message';
      check(); fill(input, username); fill(textarea, note);
      const ready = await waitFor(() => visible(form) && visible(button) && !button.disabled && button.getAttribute('aria-disabled') !== 'true', formWaitMs);
      if (!ready || !visible(input) || !visible(textarea) || input.value !== username || textarea.value !== note || input.closest('form') !== form || textarea.closest('form') !== form || button.closest('form') !== form || all(document, '[role="dialog"]').length) { reason = 'native-fill-not-ready'; return unavailable(); }
      check();
      if (replacePending && readRelationship() !== 0) return unavailable();

      entry.stage = 'send-confirmation';
      entry.clicked = true;
      button.click();
      const end = Date.now() + (timing.waitMs || (replacePending ? 140000 : 170000));
      do {
        check();

        if (!visible(form)) return { uncertain: true, cancelled: entry.cancelled };
        if (text(form, '[role="status"]')) return { ok: true, status: 204 };
        if (text(form, '[role="alert"]')) return { failed: true, needsAttention: true, cancelled: entry.cancelled };
        if (all(document, '[role="dialog"], iframe[title*="CAPTCHA"], iframe[src*="captcha"]').length) entry.verification = true;
        await pause();
      } while (Date.now() < end);
      return { uncertain: true, needsAttention: entry.verification, cancelled: entry.cancelled };
    } catch {
      return entry.clicked || entry.cancelClicked ? { uncertain: true, cancelled: entry.cancelled } : changed() ? { sessionChanged: true } : unavailable();
    } finally {
      entry.verification = false;

      controller.abort();
    }
  })();
  return entry.promise;
}

module.exports = { useSupportFriendForm };
