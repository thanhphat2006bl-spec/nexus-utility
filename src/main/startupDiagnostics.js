'use strict';
const fs = require('node:fs'), path = require('node:path'), net = require('node:net'), crypto = require('node:crypto');
async function startupDiagnostics({ directory, executable, port, attached = false, fetcher = fetch, disk = fs }) {
  const checks = [];
  checks.push({ key: 'client', ok: !!executable && disk.existsSync(executable), detail: executable ? path.basename(executable) : 'Không tìm thấy ứng dụng Discord.' });
  let temporary;
  try {
    disk.mkdirSync(directory, { recursive: true });
    temporary = path.join(directory, '.orb-check-' + crypto.randomUUID());
    disk.writeFileSync(temporary, '', { flag: 'wx' });
    checks.push({ key: 'storage', ok: true, detail: 'Thư mục dữ liệu tài khoản có thể ghi.' });
  } catch { checks.push({ key: 'storage', ok: false, detail: 'Không thể ghi vào thư mục dữ liệu; hãy kiểm tra dung lượng đĩa và quyền thư mục.' }); }
  finally { if (temporary) try { disk.unlinkSync(temporary); } catch {} }
  if (attached) checks.push({ key: 'port', ok: true, detail: 'Kết nối của tài khoản này đang mở sẵn.' });
  else if (!Number.isInteger(port) || port < 1024 || port > 65535) checks.push({ key: 'port', ok: false, detail: 'Không tìm thấy cổng kết nối hợp lệ.' });
  else {
    const free = await new Promise(resolve => { const server=net.createServer();server.once('error',()=>resolve(false));server.listen(port,'127.0.0.1',()=>server.close(()=>resolve(true))); });
    checks.push({ key: 'port', ok: free, detail: free ? 'Cổng kết nối khả dụng.' : 'Cổng đang được tiến trình khác sử dụng; không có tiến trình nào bị đóng.' });
  }
  try { const response = await fetcher('https://discord.com/api/v9/gateway', { signal: AbortSignal.timeout(7000), redirect: 'error' });
    checks.push({ key:'network',ok:response.ok,detail:response.ok?'Discord đang phản hồi.':'Không thể xác minh kết nối tới Discord.' });
  } catch { checks.push({ key:'network',ok:false,detail:'Không thể xác minh kết nối tới Discord. Hãy kiểm tra mạng và cài đặt VPN.' }); }
  return { ok: checks.every(c=>c.ok), checks, checkedAt: Date.now() };
}
module.exports = { startupDiagnostics };
