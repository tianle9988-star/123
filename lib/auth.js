// 管理员登录会话（内存保存，服务重启后需要重新登录）
const crypto = require('crypto');

const sessions = new Map(); // token -> { createdAt }
const SESSION_TTL = 1000 * 60 * 60 * 12; // 12 小时

// 登录失败限制：同一 IP 连续失败 10 次后锁定 10 分钟
const loginFails = new Map(); // ip -> { count, lockedUntil }
const MAX_FAILS = 10;
const LOCK_MS = 1000 * 60 * 10;

function createSession() {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { createdAt: Date.now() });
  return token;
}

function destroySession(token) {
  if (token) sessions.delete(token);
}

function isValidSession(token) {
  if (!token) return false;
  const s = sessions.get(token);
  if (!s) return false;
  if (Date.now() - s.createdAt > SESSION_TTL) {
    sessions.delete(token);
    return false;
  }
  return true;
}

function isLocked(ip) {
  const f = loginFails.get(ip);
  return !!(f && f.lockedUntil && f.lockedUntil > Date.now());
}

function recordFail(ip) {
  const f = loginFails.get(ip) || { count: 0, lockedUntil: 0 };
  f.count += 1;
  if (f.count >= MAX_FAILS) {
    f.lockedUntil = Date.now() + LOCK_MS;
    f.count = 0;
  }
  loginFails.set(ip, f);
}

function clearFails(ip) {
  loginFails.delete(ip);
}

function getTokenFromRequest(req) {
  const cookie = req.headers.cookie || '';
  const match = cookie.match(/(?:^|;\s*)admin_token=([a-f0-9]+)/);
  return match ? match[1] : null;
}

// Express 中间件：保护后台接口
function requireAdmin(req, res, next) {
  if (!isValidSession(getTokenFromRequest(req))) {
    return res.status(401).json({ error: '请先登录' });
  }
  next();
}

module.exports = {
  createSession,
  destroySession,
  isValidSession,
  isLocked,
  recordFail,
  clearFails,
  getTokenFromRequest,
  requireAdmin
};
