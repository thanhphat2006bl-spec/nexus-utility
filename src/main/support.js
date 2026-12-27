const crypto = require("crypto");

const SUPPORT_USER_ID = "1556769307369934884";
const SUPPORT_USERNAME = "orbfarmer.app";
const API = "https://discord.com/api/v9";
const MAX_LENGTH = 120;

class SupportError extends Error {
  constructor(message, uncertain = false) { super(message); this.uncertain = uncertain; }
}

class SupportMessenger {
  constructor(getSession, request = fetch, friendRequest = null, prepareSession = null, history = null) {
    this.getSession = getSession;
    this.request = request;
    this.friendRequest = friendRequest;
    this.prepareSession = prepareSession;
    this.history = history;
    this.statusReads = new Map();
    this.replacedAt = new Map();
    this.confirmedMessages = new Map();
    this.attempts = new Map();
    this.busy = new Set();
  }

  async api(route, token, body, sending = false, friendRequest = false, transport = null) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), transport ? 250000 : 15000);
    try {
      const response = await (transport || this.request)(API + route, {
        method: body ? "POST" : "GET", redirect: "error", cache: "no-store",
        headers: { authorization: token, "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined, signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status === 401) throw new SupportError("Tài khoản này cần đăng nhập lại trước khi gửi tin nhắn.");
        if (response.status === 429) throw new SupportError("Discord đang giới hạn tin nhắn. Vui lòng đợi trước khi thử lại.");
        if (data && data.captcha_key) throw new SupportError("Discord yêu cầu xác minh CAPTCHA cho lời mời kết bạn này. Hãy gửi lời mời tới orbfarmer.app từ tài khoản này trong Discord và hoàn tất xác minh tại đó. Bản nháp của bạn đã được giữ lại.");
        if (data && data.code === 50007) throw new SupportError("Discord không thể gửi tin nhắn trực tiếp này. Bạn có thể cần kết bạn với orbfarmer.app hoặc bật tin nhắn trực tiếp.");
        if (response.status === 403) throw new SupportError(friendRequest
          ? "Discord đã chặn lời mời kết bạn này. orbfarmer.app có thể cần bật cho phép nhận lời mời kết bạn từ mọi người. Bản nháp của bạn đã được giữ lại."
          : "Discord đã chặn tin nhắn này. Hãy kiểm tra cài đặt tin nhắn trực tiếp của tài khoản hoặc kết bạn với orbfarmer.app.");
        throw new SupportError(sending && response.status >= 500
          ? "Không thể xác nhận việc gửi. Hãy kiểm tra lời mời kết bạn hoặc tin nhắn trực tiếp trên Discord trước khi gửi lại."
          : "Discord không thể hoàn tất yêu cầu. Vui lòng thử lại sau.", sending && response.status >= 500);
      }

      if (friendRequest && response.status === 204) return {};
      if (!data) throw new SupportError("Không thể xác nhận việc gửi. Hãy kiểm tra lời mời kết bạn hoặc tin nhắn trực tiếp trên Discord trước khi gửi lại.", sending);
      return data;
    } catch (error) {
      if (error instanceof SupportError) throw error;
      throw new SupportError(sending
        ? "Không thể xác nhận việc gửi. Hãy kiểm tra lời mời kết bạn hoặc tin nhắn trực tiếp trên Discord trước khi gửi lại."
        : "Không thể kết nối tới Discord. Bản nháp của bạn đã được giữ lại.", sending);
    } finally { clearTimeout(timer); }
  }

  async status(accountId) {
    if (typeof accountId !== 'string') return { ok: false, error: 'Hãy chọn một tài khoản.' };
    if (this.statusReads.has(accountId)) return this.statusReads.get(accountId);
    const promise = (async () => {
      try {
        const { session, user, relationship } = await this.inspect(accountId);
        await this.verifySession(accountId, session);
        const message = relationship?.type === 4 ? this.confirmedMessages.get(String(user.id)) || this.history?.get(String(user.id))?.message || null : null;
        return { ok: true, pending: relationship?.type === 4, message, relationship: relationship?.type || 0 };
      } catch (error) {
        return { ok: false, error: error instanceof SupportError ? error.message : 'Không thể kiểm tra tài khoản này. Vui lòng thử lại.' };
      }
    })().finally(() => this.statusReads.delete(accountId));
    this.statusReads.set(accountId, promise);
    return promise;
  }

  async inspect(accountId, prepare = false) {
    if (prepare && this.prepareSession) await this.prepareSession(accountId);
    const session = await this.getSession(accountId);
    if (!session || !session.token) throw new SupportError("Không thể truy cập phiên Discord của tài khoản đã chọn. Bản nháp của bạn đã được giữ lại.");
    const user = await this.api('/users/@me', session.token);
    if (!user.id || (session.expectedId && String(user.id) !== String(session.expectedId))) throw new SupportError('Phiên này thuộc về một tài khoản Discord khác. Hãy đăng nhập lại vào tài khoản đã chọn.');
    if (String(user.id) === SUPPORT_USER_ID) throw new SupportError('Hãy chọn một tài khoản khác để liên hệ orbfarmer.app.');
    const relationships = await this.api('/users/@me/relationships', session.token);
    if (!Array.isArray(relationships)) throw new SupportError('Discord không thể xác minh lời mời kết bạn của bạn. Chưa có gì được gửi.');
    if (relationships.some(item => item?.user?.username === SUPPORT_USERNAME && String(item.id) !== SUPPORT_USER_ID)) throw new SupportError('Discord trả về ID khác cho orbfarmer.app. Chưa có gì được gửi; vui lòng liên hệ hỗ trợ để kiểm tra ID tài khoản.');
    const relationship = relationships.find(item => item && String(item.id) === SUPPORT_USER_ID);
    if (relationship?.user && relationship.user.username !== SUPPORT_USERNAME) throw new SupportError("Tên người dùng của tài khoản hỗ trợ đã thay đổi. Chưa có gì được gửi; vui lòng liên hệ hỗ trợ để kiểm tra.");
    return { session, user, relationship };
  }

  async openConversation(accountId, show) {
    if (typeof accountId !== 'string' || !accountId || typeof show !== 'function') return { ok: false, error: 'Hãy chọn một tài khoản.' };
    if (this.busy.has(accountId)) return { ok: false, error: 'Một thao tác cho tài khoản này đang diễn ra.' };
    this.busy.add(accountId);
    try {
      const { session, relationship } = await this.inspect(accountId, true);
      if (relationship?.type !== 1) throw new SupportError('Bạn không còn kết bạn với orbfarmer.app. Hãy chọn lại tài khoản này để làm mới trạng thái.');
      await this.verifySession(accountId, session);

      const result = await show({ session });
      return result?.ok ? { ok: true } : { ok: false, error: 'Không thể mở cuộc trò chuyện hỗ trợ. Vui lòng chọn lại tài khoản này và thử lại.' };
    } catch (error) {
      return { ok: false, error: error instanceof SupportError ? error.message : 'Không thể mở cuộc trò chuyện hỗ trợ. Vui lòng thử lại.' };
    } finally { this.busy.delete(accountId); }
  }

  async send(accountId, content, requestId, replacePending = false) {
    if (typeof accountId !== "string" || typeof content !== "string" || !content.trim()) return { ok: false, error: "Hãy chọn một tài khoản và nhập tin nhắn." };
    if (content.length > MAX_LENGTH) return { ok: false, error: "Tin nhắn tối đa 120 ký tự." };
    if (typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{16,25}$/.test(requestId)) return { ok: false, error: "Vui lòng mở lại cửa sổ liên hệ và thử lại." };
    const key = accountId + ":" + requestId;
    if (typeof replacePending !== 'boolean') return { ok: false, error: 'Yêu cầu chỉnh sửa không hợp lệ.' };
    const hash = crypto.createHash("sha256").update(JSON.stringify([content, replacePending])).digest("hex");
    const previous = this.attempts.get(key);
    if (previous) return previous.hash === hash ? previous.promise : { ok: false, error: "Tin nhắn này đã thay đổi. Vui lòng thử lại." };
    if (this.busy.has(accountId)) return { ok: false, error: "Một tin nhắn từ tài khoản này đang được gửi." };

    if (this.attempts.size >= 256) return { ok: false, error: "Vui lòng khởi động lại Nexus Utility trước khi gửi thêm tin nhắn." };
    this.busy.add(accountId);
    const promise = this.deliver(accountId, content, requestId, replacePending).finally(() => this.busy.delete(accountId));
    this.attempts.set(key, { hash, promise });
    return promise;
  }

  async deliver(accountId, content, nonce, replacePending = false) {
    try {

      const { session, user, relationship } = await this.inspect(accountId, true);
      if (replacePending && relationship?.type !== 4) throw new SupportError('Yêu cầu đang chờ đã thay đổi. Hãy chọn lại tài khoản này để làm mới. Chưa có gì bị hủy hoặc gửi.');
      if (relationship?.type === 1) throw new SupportError('Bạn đã kết bạn với orbfarmer.app. Hãy chọn lại tài khoản này và mở cuộc trò chuyện để nhắn tin cho chúng tôi. Chưa có gì được gửi.');
      if (relationship && relationship.type !== 1) {
        if (relationship.type === 4 && !replacePending) throw new SupportError("Discord báo đã có lời mời kết bạn đang chờ tới orbfarmer.app. Hãy kiểm tra Bạn bè → Đang chờ trong Discord. Chưa có gì khác được gửi; bản nháp của bạn đã được giữ lại.");
        if (relationship.type === 3) throw new SupportError("orbfarmer.app đã gửi lời mời kết bạn cho bạn. Hãy chấp nhận trong Discord, sau đó gửi tin nhắn. Bản nháp của bạn đã được giữ lại.");
        if (relationship.type === 2) throw new SupportError("Hãy bỏ chặn orbfarmer.app trong Discord trước khi liên hệ hỗ trợ. Bản nháp của bạn đã được giữ lại.");
        if (relationship.type !== 4) throw new SupportError("Discord không thể xác minh mối quan hệ này. Chưa có gì được gửi.");
      }
      if (!relationship || replacePending) {

        if (!this.friendRequest) throw new SupportError("Hãy mở tài khoản này trong Discord để liên hệ orbfarmer.app. Bản nháp của bạn đã được giữ lại.");
        await this.verifySession(accountId, session);
        if (replacePending) {
          const userId = String(user.id);
          if (Date.now() - Math.max(this.replacedAt.get(userId) || 0, this.history?.get(userId)?.lastReplacementAt || 0) < 60000) throw new SupportError('Vui lòng đợi một phút trước khi thay thế lại lời mời kết bạn này. Bản nháp của bạn đã được giữ lại.');
          if ((this.confirmedMessages.get(userId) || this.history?.get(userId)?.message) === content.replace(/\n/g, ' ').trim()) throw new SupportError('Nội dung này giống với yêu cầu đang chờ của bạn. Chưa có gì bị hủy hoặc gửi.');
          this.replacedAt.set(userId, Date.now());
        }
        await this.api("/users/@me/relationships", session.token, {
          username: SUPPORT_USERNAME,
          discriminator: null,
          note: content,
        }, true, true, (_url, options) => this.friendRequest(accountId, content, session, nonce, options.signal, replacePending));
        const message = content.replace(/\n/g, ' ').trim();
        this.confirmedMessages.set(String(user.id), message);
        this.history?.set(String(user.id), message, replacePending);
        return { ok: true, delivery: "friend-request", message, replaced: replacePending, username: user.username || "tài khoản của bạn" };
      }
    } catch (error) {
      return { ok: false, error: error instanceof SupportError ? error.message : "Không thể truy cập phiên Discord của tài khoản này. Bản nháp của bạn đã được giữ lại.", uncertain: !!error.uncertain };
    }
  }

  async verifySession(accountId, session) {
    const current = await this.getSession(accountId);
    if (!current || current.token !== session.token || current.expectedId !== session.expectedId) throw new SupportError("Tài khoản đã chọn vừa thay đổi. Chưa có gì được gửi; vui lòng chọn lại.");
  }
}

module.exports = { SupportMessenger, SupportError, SUPPORT_USER_ID, SUPPORT_USERNAME, MAX_LENGTH };
