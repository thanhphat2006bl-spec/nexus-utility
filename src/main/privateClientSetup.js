

const fs = require('node:fs');
function failureCode(error) {
  const visited = new Set();
  for (let n = 0; error && n < 4 && !visited.has(error); n++, error = error.cause) {
    visited.add(error);
    if (typeof error.code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(error.code)) return error.code;
  }
  return 'UNKNOWN';
}
function preparationDiagnostic(error, root, step, { disk = fs, now = Date.now } = {}) {
  let freeMiB = 'unavailable';
  try {
    const s = disk.statfsSync(root, { bigint: true });
    freeMiB = String((BigInt(s.bavail) * BigInt(s.bsize)) / 1048576n);
  } catch { /* Diagnostics must not turn a readable failure into a second error. */ }
  const phase = /^[a-z][a-z0-9-]{0,39}$/.test(step || '') ? step : 'unknown';
  return 'Chẩn đoán thiết lập: phase=' + phase + '; code=' + failureCode(error) + '; free-disk=' + freeMiB +
    'MiB; client-utc=' + new Date(now()).toISOString() + '; arch=' + process.arch + '.';
}
function preparationFailureMessage(error, phase) {
  const code = failureCode(error), raw = error?.message || 'Chuẩn bị ứng dụng Discord riêng thất bại';
  if (code === 'ENOSPC' || /\bENOSPC\b/.test(raw)) return 'Không đủ dung lượng đĩa để chuẩn bị ứng dụng Discord riêng. Hãy giải phóng bộ nhớ trên ổ chứa dữ liệu Nexus Utility, sau đó khởi động lại Nexus Utility. Các tài khoản đã lưu vẫn được giữ nguyên. (ENOSPC)';
  if (['CERT_NOT_YET_VALID', 'CERT_HAS_EXPIRED'].includes(code) || /certificate is not yet valid|certificate has expired/i.test(raw)) {
    return 'Chứng chỉ tải xuống an toàn nằm ngoài thời hạn hiệu lực. Hãy kiểm tra ngày, giờ và múi giờ máy tính; nếu đã đúng, hãy kiểm tra phần mềm bảo mật/HTTPS. Xác minh chứng chỉ vẫn đang được bật. (' + (code === 'UNKNOWN' ? 'certificate-date-error' : code) + ')';
  }
  if (phase === 'activate-private-client' && ['EPERM', 'EACCES', 'EBUSY'].includes(code)) {
    return 'Windows từ chối quyền truy cập khi đặt các tệp Discord riêng đã chuẩn bị. Hãy kiểm tra quyền thư mục dữ liệu Nexus Utility và Lịch sử bảo vệ của Windows Security, sau đó khởi động lại Nexus Utility. (' + code + ')';
  }
  return raw;
}
async function preparePrivateClient({ root, manager, serviceClient, provisioner, paths, setClientStatus, say }) {
  paths.setPrivateRoot(root, { required: true });
  let step = 'check-private-client';
  const fail = error => {
    const reason = preparationFailureMessage(error, step);
    let discordVersion = '';
    try { discordVersion = provisioner.findInstalledDiscord()?.version || ''; } catch { /* Diagnostic only. */ }
    paths.setPrivateRoot(root, { required: true, error: reason });
    setClientStatus({ ok: false, reason, discordVersion });
    say(preparationDiagnostic(error, root, step));
    say('❌ Lỗi: Không thể chuẩn bị ứng dụng riêng (' + reason + '). Các tài khoản sẽ tạm dừng; bản Discord đã cài đặt của bạn không bị thay đổi.');
    if (manager.automaticReports?.enabled?.() !== false) {
      try { manager.automaticReports?.capture(null, reason, 'provision'); } catch { /* Diagnostic only. */ }

      try { Promise.resolve(serviceClient.reportProvisionFailure({ discordVersion, step: 'provision', message: reason })).catch(() => {}); } catch { /* Diagnostic only. */ }
    }
    return { ok: false, reason };
  };
  try {

    if (provisioner.status(root).ready) {
      try {
        const done = await provisioner.refresh(root, event => {
          if (['cleanup-pending', 'retry-source-copy'].includes(event.step)) { say(event.detail); return; }
          step = event.step;
          const { detail } = event;
          if (step === 'refresh-client') say('Đang dựng lại ứng dụng Discord riêng: ' + detail);
          if (step === 'disable-updater-bootstrap') say('Đã tắt trình khởi động cập nhật không được hỗ trợ của Discord trong ứng dụng riêng.');
          if (step === 'repair-equicord-http') say('Đã sửa lỗi tra cứu yêu cầu Discord của ứng dụng riêng.');
          if (step === 'repair-native-scripts') say('Đã khôi phục script mô-đun Discord riêng từ bản cài đặt tương ứng (' + detail + ').');
          if (step === 'client-maintenance-deferred') say(detail);
          if (step === 'activate-private-client' && detail) say(detail);
          if (step === 'patch-discord' && event.percent === 0 && detail) say(detail);
        });
        if (done.client) say('✅ Đã dựng lại ứng dụng Discord riêng từ bản cài đặt mới hơn.');
        else if (done.equicord) say('✅ Đã cập nhật Equicord.');
      } catch (error) {

        if (['PRIVATE_CLIENT_READ_ACCESS','PRIVATE_CLIENT_EQ_RUNTIME','PRIVATE_CLIENT_NATIVE_SCRIPTS'].includes(error.code) || !provisioner.status(root).ready) return fail(error);
        say('⚠ Bảo trì ứng dụng riêng thất bại; giữ lại bản trước đó: ' + error.message);
      }
    } else {
      say('Đang chuẩn bị ứng dụng Discord riêng — quá trình này chỉ diễn ra một lần.');
      let lastStep = null;
      const { version } = await provisioner.provision(root, event => {
        if (['cleanup-pending', 'retry-source-copy'].includes(event.step)) { say(event.detail); return; }
        step = event.step;
        const { percent, detail } = event;
        if (step === 'activate-private-client' && detail) { say(detail); return; }
        if (step === 'patch-discord' && percent === 0 && detail) say(detail);
        if (step !== lastStep || percent % 25 === 0) {
          say('  ' + step.replace(/-/g, ' ') + (percent ? ' ' + percent + '%' : ''));
          lastStep = step;
        }
      });
      say('✅ Ứng dụng Discord riêng ' + version + ' đã sẵn sàng cùng Equicord.');
    }
    if (!provisioner.status(root).ready) return fail(new Error('Ứng dụng Discord riêng được chuẩn bị chưa hoàn chỉnh.'));
    paths.setPrivateRoot(root, { required: true });
    setClientStatus({ ok: true, reason: null, discordVersion: null });
    return { ok: true };
  } catch (error) { return fail(error); }
}

module.exports = { preparePrivateClient, preparationDiagnostic, preparationFailureMessage };
