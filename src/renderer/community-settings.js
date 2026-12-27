window.CommunitySettings = {
  create({ invoke, accounts, activeAccount, confirm, notify, errorText }) {
    const element = id => document.getElementById('community-' + id);
    const picker = element('account');
    const privacy = element('private');
    const membership = element('membership');
    const connect = element('connect');
    const erase = element('erase');
    let offer;
    let snapshot;
    let busy = false;
    let version = 0;

    function paint(message) {
      const ready = snapshot?.status === 'ready';
      const member = snapshot?.member === true;
      const unavailable = snapshot?.status === 'offline';
      const status = !picker.value ? 'Trước tiên hãy đăng nhập một tài khoản Discord trong Nexus Utility.'
        : unavailable ? 'Cài đặt người ủng hộ hiện không khả dụng. Bạn vẫn có thể mở lời mời Discord.'
          : !snapshot ? 'Đang kiểm tra cài đặt máy chủ…'
            : member ? ready ? 'Tài khoản này đã ở trong máy chủ Nexus Utility.' : 'Tài khoản này đã ở trong máy chủ. Hãy kết nối để quản lý cài đặt.'
              : ready ? 'Tài khoản này chưa tham gia máy chủ Nexus Utility.'
              : 'Kết nối tài khoản Discord này để quản lý cài đặt máy chủ.';
      element('status').textContent = message || status;
      privacy.checked = snapshot?.privateProfile !== false;
      privacy.disabled = !ready || busy;
      connect.hidden = ready;
      connect.disabled = !picker.value || unavailable || busy;
      membership.textContent = member ? 'Rời máy chủ' : 'Tham gia máy chủ';
      membership.disabled = !picker.value || busy || (member && !ready);
      erase.disabled = !ready || busy;
      picker.disabled = busy || !picker.options.length;
    }

    async function run(action, message) {
      if (!picker.value || busy) return;
      const id = picker.value;
      const request = ++version;
      busy = true;
      paint(message);
      try {
        const result = await action(id);
        if (request !== version) return;
        snapshot = result.member === undefined && snapshot ? { ...snapshot, ...result } : result;
        if (result.deleted !== undefined) {
          notify(result.deleted ? `Đã xóa ${result.deleted} tin nhắn cảm ơn cũ.` : 'Không tìm thấy tin nhắn cảm ơn cũ nào cho tài khoản này.');
        }
      } catch (error) {
        if (request === version) notify(errorText(error, 'Không thể cập nhật cài đặt máy chủ Discord.'), 'err');
      } finally {
        if (request === version) {
          busy = false;
          paint();
        }
      }
    }

    function refresh() {
      if (busy) return;
      if (!picker.value) { snapshot = null; paint(); return; }
      return run(id => invoke('community:status', id));
    }

    function show() {
      if (busy) return;
      const options = accounts().filter(account => account.discordId);
      const selected = picker.value || activeAccount();
      picker.replaceChildren(...options.map(account => new Option(
        account.identity?.globalName || account.label || 'Tài khoản Discord', account.id
      )));
      if (options.some(account => account.id === selected)) picker.value = selected;
      snapshot = null;
      return refresh();
    }

    async function refreshOffer() {
      element('offer').hidden = true;
      await invoke('community:refresh').catch(() => {});
    }

    async function openInvite(id) {
      const result = await invoke('community:openNativeInvite', id);
      if (result?.member === true) notify(result.joined ? 'Bạn đã tham gia máy chủ Discord Nexus Utility.' : 'Tài khoản này đã ở trong máy chủ rồi.');
      else notify('Không thể xác minh việc tham gia. Bạn có thể dùng nút Discord để tham gia thủ công.', 'err');
      await refreshOffer();
      return result;
    }

    function bind() {
      picker.addEventListener('change', () => { snapshot = null; void refresh(); });
      window.addEventListener('focus', () => {
        if (document.getElementById('settings-dialog').open && !document.getElementById('settings-community').hidden) void refresh();
      });
      connect.addEventListener('click', () => run(id => invoke('community:authorize', id), 'Hãy xác nhận tài khoản đã chọn trong trình duyệt.'));
      membership.addEventListener('click', async () => {
        if (snapshot?.member !== true) return run(async id => {
          const result = await openInvite(id);
          return { status: snapshot?.status || 'signed-out', privateProfile: privacy.checked, member: result.member };
        }, 'Đang tham gia máy chủ Discord Nexus Utility…');
        const chosen = picker.value;
        if (await confirm({ title: 'Rời khỏi máy chủ Nexus Utility?', bodyHtml: '<p>Bạn có thể tham gia lại bất cứ lúc nào trong phần Cài đặt máy chủ Discord.</p>', confirmLabel: 'Rời máy chủ' }) && picker.value === chosen) {
          await run(id => invoke('community:action', id, 'leave'), 'Đang rời máy chủ…');
        }
      });
      privacy.addEventListener('change', event => {
        const privateProfile = event.target.checked;
        void run(id => invoke('community:action', id, 'privacy', privateProfile), 'Đang lưu cài đặt quyền riêng tư…');
      });
      erase.addEventListener('click', async () => {
        const chosen = picker.value;
        if (await confirm({
          title: 'Xóa các tin nhắn cảm ơn cũ?',
          bodyHtml: '<p>Thao tác này sẽ xóa các tin nhắn cảm ơn cũ của Nexus Utility cho tài khoản đã chọn và không thể hoàn tác.</p>',
          confirmLabel: 'Xóa tin nhắn', confirmClass: 'danger',
        }) && picker.value === chosen) {
          await run(id => invoke('community:action', id, 'erase'), 'Đang xóa tin nhắn cảm ơn cũ…');
        }
      });
      element('offer-dismiss').addEventListener('click', async () => {
        if (!offer) return;
        try {
          await invoke('community:dismiss', offer.id);
          await refreshOffer();
        } catch (error) { notify(errorText(error, 'Không thể đóng lời mời Discord.'), 'err'); }
      });
      element('offer-open').addEventListener('click', async event => {
        if (!offer) return;
        const button = event.currentTarget;
        button.disabled = true;
        try { await openInvite(offer.id); }
        catch (error) { notify(errorText(error, 'Không thể mở lời mời Discord.'), 'err'); }
        finally { button.disabled = false; }
      });
    }

    return { bind, show, refreshOffer };
  },
};
