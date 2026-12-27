'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { selection, isId } = require('./profileMakerModel');

class ProfileMakerStore {
  constructor(file) { this.file = file; }
  read() {
    if (!fs.existsSync(this.file)) return { version: 1, accounts: {} };
    let data;
    try { data = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { throw new Error('Không thể đọc dữ liệu Trình tạo hồ sơ. Tệp đã được giữ nguyên.'); }
    if (data?.version !== 1 || !data.accounts || typeof data.accounts !== 'object' || Array.isArray(data.accounts)) throw new Error('Định dạng dữ liệu Trình tạo hồ sơ không được hỗ trợ. Tệp đã được giữ nguyên.');
    return data;
  }
  write(data) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = this.file + '.' + crypto.randomUUID() + '.tmp';
    let fd;
    try {
      fd = fs.openSync(temp, 'wx', 0o600);
      fs.writeFileSync(fd, JSON.stringify(data, null, 2)); fs.fsyncSync(fd); fs.closeSync(fd); fd = null;
      fs.renameSync(temp, this.file);
    } finally { if (fd != null) fs.closeSync(fd); if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  }
  account(data, id) {
    if (!isId(id)) throw new Error('Tài khoản Discord không hợp lệ.');
    const a = data.accounts[id] ||= { presets: [], intents: [] };
    if (!a || !Array.isArray(a.presets) || !Array.isArray(a.intents) || a.presets.length > 100) throw new Error('Dữ liệu Trình tạo hồ sơ không hợp lệ. Tệp đã được giữ nguyên.');
    return a;
  }
  list(id) {
    const data = this.read(), presets = this.account(data, id).presets;
    try {
      for (const p of presets) {
        if (typeof p.id !== 'string' || !/^[a-f\d-]{36}$/i.test(p.id) || typeof p.name !== 'string' || !p.name.trim() || p.name.length > 60) throw new Error('Mẫu thiết lập không hợp lệ');
        selection(p.selection);
      }
    } catch { throw new Error('Một mẫu thiết lập đã lưu không hợp lệ. Tệp đã được giữ nguyên.'); }
    return structuredClone(presets);
  }
  save(id, input) {
    const name = typeof input?.name === 'string' ? input.name.trim().slice(0, 60) : '';
    if (!name) throw new Error('Hãy đặt tên cho mẫu thiết lập này.');
    const chosen = selection(input.selection), data = this.read(), account = this.account(data, id);
    let index = input.id ? account.presets.findIndex(p => p.id === input.id) : -1;
    if (input.id && index < 0) throw new Error('Mẫu thiết lập này không còn tồn tại.');
    if (index < 0 && account.presets.length >= 100) throw new Error('Bạn có thể lưu tối đa 100 mẫu thiết lập cho mỗi tài khoản.');
    const preset = { id: input.id || crypto.randomUUID(), name, selection: chosen, updatedAt: Date.now(),

      labels: Object.fromEntries(Object.entries(input.labels || {}).filter(([k, v]) => ['avatar', 'effect', 'nameplate', 'frame'].includes(k) && typeof v === 'string').map(([k, v]) => [k, v.slice(0, 160)])) };
    if (index < 0) account.presets.push(preset); else account.presets[index] = preset;
    this.write(data); return structuredClone(preset);
  }
  remove(id, presetId) {
    const data = this.read(), a = this.account(data, id), index = a.presets.findIndex(p => p.id === presetId);
    if (index < 0) throw new Error('Mẫu thiết lập này không còn tồn tại.');
    a.presets.splice(index, 1); this.write(data);
  }
  pending(id) { const d = this.read(); return structuredClone(this.account(d, id).intents.filter(i => i.state === 'attempted' || i.state === 'unknown')); }
  cooldown(id, until) {
    const d = this.read(), a = this.account(d, id);
    if (until !== undefined) { a.cooldownUntil = Math.max(a.cooldownUntil || 0, until); this.write(d); }
    return a.cooldownUntil || 0;
  }
  attempt(id, value) {
    const d = this.read(), a = this.account(d, id);
    if (a.intents.some(i => i.state === 'attempted' || i.state === 'unknown')) throw new Error('Một thao tác trước đó cần được kiểm tra trước khi mua hoặc trang bị thêm. Hãy làm mới trạng thái trước.');
    const intent = { ...value, id: crypto.randomUUID(), at: Date.now(), state: 'attempted' };
    a.intents.push(intent);

    a.intents = a.intents.filter(i => i.state === 'attempted' || i.state === 'unknown' || i.at > Date.now() - 90 * 86400000).slice(-500);
    this.write(d); return structuredClone(intent);
  }
  finish(id, intentId, state) {
    if (!['confirmed', 'refused', 'unknown'].includes(state)) throw new Error('Kết quả thao tác không hợp lệ.');
    const d = this.read(), intent = this.account(d, id).intents.find(i => i.id === intentId);
    if (!intent) throw new Error('Không tìm thấy bản ghi thao tác.');
    intent.state = state; intent.checkedAt = Date.now(); this.write(d);
  }
  receipt(id, intentId, result) {
    const d = this.read(), intent = this.account(d, id).intents.find(i => i.id === intentId);
    if (!intent || intent.kind !== 'equip' || !['attempted', 'unknown'].includes(intent.state)) throw new Error('Không tìm thấy bản ghi thao tác hồ sơ.');
    if (!result || ['colors', 'badges', 'badgeOrder', 'status'].some(k => typeof result[k] !== 'boolean')) throw new Error('Biên nhận lưu hồ sơ không hợp lệ.');
    intent.applied = { colors: result.colors, badges: result.badges, badgeOrder: result.badgeOrder, status: result.status };
    for (const key of ['name','nameStyle','tag','avatar','banner','bannerColor','bio','pronouns']) if (result[key] !== undefined) { if (typeof result[key] !== 'boolean') throw new Error('Biên nhận lưu hồ sơ không hợp lệ.'); intent.applied[key]=result[key]; }
    for(const key of ['avatarHash','bannerHash'])if(result[key]!==undefined){if(result[key]!==null&&(typeof result[key]!=='string'||!/^(?:a_)?[a-f0-9]{32}$/.test(result[key])))throw new Error('Biên nhận lưu ảnh không hợp lệ.');intent.applied[key]=result[key];}
    this.write(d); return structuredClone(intent);
  }
}
module.exports = { ProfileMakerStore };
