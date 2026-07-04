#!/usr/bin/env node
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

const DATA_DIR = path.join(__dirname, 'data');
const KEYS_FILE = path.join(DATA_DIR, 'keys.json');
const FILES_DIR = path.join(__dirname, 'files');

// ---------------------------------------------------------------------------
// 数据存储
// ---------------------------------------------------------------------------

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(FILES_DIR)) fs.mkdirSync(FILES_DIR, { recursive: true });
  if (!fs.existsSync(KEYS_FILE)) fs.writeFileSync(KEYS_FILE, '[]');
}

function loadKeys() {
  try { return JSON.parse(fs.readFileSync(KEYS_FILE, 'utf8')); }
  catch { return []; }
}

function saveKeys(keys) {
  fs.writeFileSync(KEYS_FILE, JSON.stringify(keys, null, 2));
}

function listFiles() {
  try {
    return fs.readdirSync(FILES_DIR, { withFileTypes: true })
      .filter(e => e.isFile() && !e.name.startsWith('.'))
      .map(e => {
        const st = fs.statSync(path.join(FILES_DIR, e.name));
        return { name: e.name, size: st.size, mtime: st.mtimeMs };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  } catch { return []; }
}

/**
 * 卡密结构:
 *   key, note, createdAt, disabled
 *   durationMs (null=永久), startOnFirstUse, activatedAt, expiresAt
 *   maxUses (null=不限, 1=一次性, N=N次)
 *   usedCount  已使用次数
 *   autoDownload (null=显示列表, 'filename'=自动下载指定文件)
 */

function keyStatus(k) {
  if (k.disabled) return '已禁用';
  if (k.maxUses !== null && (k.usedCount || 0) >= k.maxUses) return '已用完';
  if (k.durationMs === null) return '永久有效';
  if (k.startOnFirstUse && !k.activatedAt) return '未使用';
  if (k.expiresAt && Date.now() > k.expiresAt) return '已过期';
  return '有效';
}

// 判断是否允许新登录
function isKeyLoginable(k) {
  if (k.disabled) return false;
  if (k.maxUses !== null && (k.usedCount || 0) >= k.maxUses) return false;
  if (k.durationMs !== null) {
    if (k.startOnFirstUse && !k.activatedAt) return true; // 首次使用尚未激活,允许
    if (k.expiresAt && Date.now() > k.expiresAt) return false;
  }
  return true;
}

// 判断已有会话是否仍合法(不再检查 maxUses,会话已创建)
function isSessionKeyValid(k) {
  if (k.disabled) return false;
  if (k.durationMs !== null && k.expiresAt && Date.now() > k.expiresAt) return false;
  return true;
}

// ---------------------------------------------------------------------------
// 会话
// ---------------------------------------------------------------------------

const sessions = new Map();
const SESSION_TTL = 12 * 60 * 60 * 1000;

function createSession(type, key) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { type, key, expiresAt: Date.now() + SESSION_TTL });
  return token;
}

function getSession(req, type) {
  const cookies = parseCookies(req);
  const token = type === 'admin' ? cookies.admin_token : cookies.token;
  if (!token) return null;
  const s = sessions.get(token);
  if (!s || s.type !== type || Date.now() > s.expiresAt) {
    if (s) sessions.delete(token);
    return null;
  }
  if (type === 'user') {
    const k = loadKeys().find(x => x.key === s.key);
    if (!k || !isSessionKeyValid(k)) { sessions.delete(token); return null; }
  }
  return s;
}

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

const attempts = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const rec = (attempts.get(ip) || []).filter(t => now - t < 60000);
  rec.push(now);
  attempts.set(ip, rec);
  return rec.length > 10;
}

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...headers });
  res.end(body);
}
function sendJSON(res, status, obj, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); } });
    req.on('error', reject);
  });
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function genKey() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const seg = () => Array.from(crypto.randomBytes(4)).map(b => chars[b % chars.length]).join('');
  return `${seg()}-${seg()}-${seg()}-${seg()}`;
}
function fmtTime(ms) {
  if (!ms) return '-';
  const d = new Date(ms), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function fmtDuration(ms) {
  if (ms === null) return '永久';
  const h = ms / 3600000;
  return h < 24 ? `${h} 小时` : `${h / 24} 天`;
}
function humanSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n/1024).toFixed(1) + ' KB';
  if (n < 1073741824) return (n/1048576).toFixed(1) + ' MB';
  return (n/1073741824).toFixed(2) + ' GB';
}

// ---------------------------------------------------------------------------
// 页面
// ---------------------------------------------------------------------------

const BASE_CSS = `
* { margin:0; padding:0; box-sizing:border-box; }
body { font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;
       background:#0f172a; color:#e2e8f0; min-height:100vh; }
a { color:#60a5fa; text-decoration:none; }
.card { background:#1e293b; border:1px solid #334155; border-radius:12px; padding:32px; }
input,select { width:100%; padding:10px 12px; border-radius:8px; border:1px solid #475569;
  background:#0f172a; color:#e2e8f0; font-size:15px; outline:none; }
input:focus,select:focus { border-color:#60a5fa; }
button { padding:10px 18px; border:none; border-radius:8px; background:#3b82f6;
  color:#fff; font-size:15px; cursor:pointer; }
button:hover { background:#2563eb; }
button.danger { background:#dc2626; } button.danger:hover { background:#b91c1c; }
button.gray { background:#475569; } button.gray:hover { background:#334155; }
.err { color:#f87171; font-size:14px; min-height:20px; margin-top:10px; }
table { width:100%; border-collapse:collapse; font-size:14px; }
th,td { padding:10px 8px; text-align:left; border-bottom:1px solid #334155; }
th { color:#94a3b8; font-weight:500; }
.tag { padding:2px 10px; border-radius:99px; font-size:12px; }
.tag.ok { background:#14532d; color:#86efac; }
.tag.bad { background:#7f1d1d; color:#fca5a5; }
.tag.warn { background:#713f12; color:#fde047; }
.tag.info { background:#1e3a8a; color:#93c5fd; }
.tag.used { background:#581c87; color:#e9d5ff; }
`;

function pageLogin() {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>卡密验证</title><style>${BASE_CSS}
body { display:flex; align-items:center; justify-content:center; }
.card { width:360px; }
h1 { font-size:20px; margin-bottom:8px; text-align:center; }
p.sub { color:#94a3b8; font-size:14px; text-align:center; margin-bottom:24px; }
button { width:100%; margin-top:16px; }
#spinner { display:none; text-align:center; margin-top:14px; color:#94a3b8; font-size:14px; }
</style></head><body>
<div class="card">
  <h1>🔐 卡密验证</h1>
  <p class="sub">请输入卡密以获取文件</p>
  <input id="key" placeholder="请输入卡密" autocomplete="off" autofocus>
  <button id="btn" onclick="login()">进 入</button>
  <div id="spinner">验证中，请稍候…</div>
  <div class="err" id="err"></div>
</div>
<script>
document.getElementById('key').addEventListener('keydown', e => { if(e.key==='Enter') login(); });
async function login() {
  const key = document.getElementById('key').value.trim();
  if (!key) return;
  document.getElementById('btn').disabled = true;
  document.getElementById('spinner').style.display = '';
  document.getElementById('err').textContent = '';
  const r = await fetch('/api/login', { method:'POST',
    headers:{'Content-Type':'application/json'}, body:JSON.stringify({key}) });
  const d = await r.json();
  if (d.ok) {
    location.href = d.redirect || '/files';
  } else {
    document.getElementById('err').textContent = d.error || '卡密无效';
    document.getElementById('btn').disabled = false;
    document.getElementById('spinner').style.display = 'none';
  }
}
</script></body></html>`;
}

function pageAutoDownload(filename) {
  const enc = encodeURIComponent(filename);
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>文件获取成功</title><style>${BASE_CSS}
body { display:flex; align-items:center; justify-content:center; }
.card { width:420px; text-align:center; }
.icon { font-size:56px; margin-bottom:16px; }
h1 { font-size:22px; margin-bottom:8px; }
p { color:#94a3b8; font-size:15px; margin-bottom:24px; }
.filename { background:#0f172a; border-radius:8px; padding:10px 16px;
  font-family:monospace; color:#86efac; font-size:15px; margin-bottom:24px;
  word-break:break-all; }
button { width:100%; }
</style></head><body>
<div class="card">
  <div class="icon">✅</div>
  <h1>卡密验证成功</h1>
  <p>您的文件已准备好，正在自动下载…</p>
  <div class="filename">${esc(filename)}</div>
  <a href="/download/${enc}"><button>重新下载</button></a>
  <div style="margin-top:14px">
    <a href="/logout" style="color:#94a3b8;font-size:13px">退出</a>
  </div>
</div>
<script>
// 自动触发下载
window.addEventListener('load', () => {
  const a = document.createElement('a');
  a.href = '/download/${enc}';
  a.download = '';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
});
</script></body></html>`;
}

function pageFiles(session) {
  const k = loadKeys().find(x => x.key === session.key);
  const expireInfo = k
    ? (k.durationMs === null ? '永久有效' : `有效期至 ${fmtTime(k.expiresAt)}`)
    : '';
  const entries = listFiles();
  const rows = entries.map(f => `
    <tr>
      <td>📄 ${esc(f.name)}</td>
      <td>${humanSize(f.size)}</td>
      <td>${fmtTime(f.mtime)}</td>
      <td>
        <a href="/view/${encodeURIComponent(f.name)}" target="_blank">查看</a>
        &nbsp;&nbsp;
        <a href="/download/${encodeURIComponent(f.name)}">下载</a>
      </td>
    </tr>`).join('');
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>文件列表</title><style>${BASE_CSS}
.wrap { max-width:860px; margin:40px auto; padding:0 16px; }
.top { display:flex; justify-content:space-between; align-items:center; margin-bottom:20px; }
h1 { font-size:20px; } .meta { color:#94a3b8; font-size:13px; }
.empty { color:#94a3b8; text-align:center; padding:40px 0; }
</style></head><body>
<div class="wrap">
  <div class="top">
    <div><h1>📁 文件列表</h1><div class="meta">${esc(expireInfo)}</div></div>
    <a href="/logout"><button class="gray">退出</button></a>
  </div>
  <div class="card" style="padding:16px 24px">
    ${entries.length
      ? `<table><tr><th>文件名</th><th>大小</th><th>修改时间</th><th>操作</th></tr>${rows}</table>`
      : '<div class="empty">暂无文件 —— 将文件放入 files/ 目录即可</div>'}
  </div>
</div></body></html>`;
}

function pageAdminLogin() {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>管理员登录</title><style>${BASE_CSS}
body { display:flex; align-items:center; justify-content:center; }
.card { width:360px; }
h1 { font-size:20px; margin-bottom:24px; text-align:center; }
button { width:100%; margin-top:16px; }
</style></head><body>
<div class="card">
  <h1>⚙️ 管理员登录</h1>
  <input id="pw" type="password" placeholder="管理员密码" autofocus>
  <button onclick="login()">登 录</button>
  <div class="err" id="err"></div>
</div>
<script>
document.getElementById('pw').addEventListener('keydown', e => { if(e.key==='Enter') login(); });
async function login() {
  const r = await fetch('/api/admin/login', { method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({password:document.getElementById('pw').value}) });
  const d = await r.json();
  if (d.ok) location.reload();
  else document.getElementById('err').textContent = d.error || '密码错误';
}
</script></body></html>`;
}

function pageAdmin() {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>卡密管理</title><style>${BASE_CSS}
.wrap { max-width:1100px; margin:40px auto; padding:0 16px; }
.top { display:flex; justify-content:space-between; align-items:center; margin-bottom:20px; }
h1 { font-size:20px; } h2 { font-size:16px; margin-bottom:16px; }
.grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:12px; }
label { font-size:13px; color:#94a3b8; display:block; margin-bottom:6px; }
.row { margin-top:16px; display:flex; gap:12px; align-items:center; flex-wrap:wrap; }
.chk { display:flex; align-items:center; gap:8px; font-size:14px; color:#cbd5e1; }
.chk input { width:auto; }
#newKeys { margin-top:12px; font-family:monospace; font-size:14px; color:#86efac;
           white-space:pre-wrap; word-break:break-all; }
td.mono { font-family:monospace; }
.actions button { padding:5px 12px; font-size:13px; }
.copy { cursor:pointer; }
.badge { font-size:11px; padding:1px 7px; border-radius:99px;
         background:#1e3a8a; color:#93c5fd; margin-left:4px; vertical-align:middle; }
</style></head><body>
<div class="wrap">
  <div class="top">
    <h1>⚙️ 卡密管理</h1>
    <div>
      <a href="/files"><button class="gray" style="margin-right:8px">文件页</button></a>
      <a href="/admin/logout"><button class="gray">退出</button></a>
    </div>
  </div>

  <div class="card" style="margin-bottom:20px">
    <h2>➕ 添加卡密</h2>
    <div class="grid">
      <div>
        <label>卡密内容（留空则自动生成）</label>
        <input id="customKey" placeholder="自动生成" autocomplete="off">
      </div>
      <div>
        <label>生成数量（自动生成时）</label>
        <input id="count" type="number" min="1" max="100" value="1">
      </div>
      <div>
        <label>有效期</label>
        <select id="duration">
          <option value="1">1 小时</option>
          <option value="24" selected>1 天</option>
          <option value="72">3 天</option>
          <option value="168">7 天</option>
          <option value="720">30 天</option>
          <option value="2160">90 天</option>
          <option value="8760">365 天</option>
          <option value="custom">自定义（小时）</option>
          <option value="forever">永久</option>
        </select>
      </div>
      <div id="customDurBox" style="display:none">
        <label>自定义时长（小时）</label>
        <input id="customDur" type="number" min="1" value="48">
      </div>
      <div>
        <label>使用次数限制</label>
        <select id="maxUses">
          <option value="1">一次性（用完即失效）</option>
          <option value="0" selected>不限次数</option>
          <option value="custom">自定义次数</option>
        </select>
      </div>
      <div id="customUsesBox" style="display:none">
        <label>自定义次数</label>
        <input id="customUses" type="number" min="2" value="5">
      </div>
      <div>
        <label>自动下载文件（可选）</label>
        <select id="autoDownload">
          <option value="">显示文件列表</option>
        </select>
      </div>
      <div>
        <label>备注</label>
        <input id="note" placeholder="可选" autocomplete="off">
      </div>
    </div>
    <div class="row">
      <span class="chk"><input type="checkbox" id="firstUse" checked>
        首次使用后才开始计时</span>
      <button onclick="addKeys()">添 加</button>
    </div>
    <div class="err" id="addErr"></div>
    <div id="newKeys"></div>
  </div>

  <div class="card" style="padding:16px 24px">
    <h2 style="margin-top:8px">📋 卡密列表</h2>
    <div id="list">加载中…</div>
  </div>
</div>
<script>
const $ = id => document.getElementById(id);
$('duration').addEventListener('change', () => {
  $('customDurBox').style.display = $('duration').value === 'custom' ? '' : 'none';
});
$('maxUses').addEventListener('change', () => {
  $('customUsesBox').style.display = $('maxUses').value === 'custom' ? '' : 'none';
});

// 加载文件列表填充自动下载下拉框
async function loadFileList() {
  const r = await fetch('/api/admin/files');
  if (!r.ok) return;
  const d = await r.json();
  const sel = $('autoDownload');
  d.files.forEach(f => {
    const o = document.createElement('option');
    o.value = f; o.textContent = f;
    sel.appendChild(o);
  });
}
loadFileList();

function tagFor(status) {
  const map = { '有效':'ok','永久有效':'ok','未使用':'info','已过期':'bad','已禁用':'warn','已用完':'used' };
  return '<span class="tag ' + (map[status]||'info') + '">' + status + '</span>';
}
function escHtml(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

async function refresh() {
  const r = await fetch('/api/admin/keys');
  if (r.status === 401) return location.reload();
  const d = await r.json();
  if (!d.keys.length) { $('list').innerHTML = '<div style="color:#94a3b8;padding:20px 0">暂无卡密</div>'; return; }
  let html = '<div style="overflow-x:auto"><table><tr>' +
    '<th>卡密</th><th>状态</th><th>使用次数</th><th>自动下载</th>' +
    '<th>有效期</th><th>过期时间</th><th>创建时间</th><th>备注</th><th>操作</th></tr>';
  for (const k of d.keys) {
    const usedCell = k.maxUses === null
      ? escHtml(k.usedCount + ' / ∞')
      : '<b>' + escHtml(k.usedCount) + '</b> / ' + escHtml(k.maxUses);
    html += '<tr>' +
      '<td class="mono copy" title="点击复制" onclick="copyKey(this)">' + escHtml(k.key) + '</td>' +
      '<td>' + tagFor(k.status) + '</td>' +
      '<td>' + usedCell + '</td>' +
      '<td>' + (k.autoDownload ? '📥 ' + escHtml(k.autoDownload) : '<span style="color:#475569">-</span>') + '</td>' +
      '<td>' + escHtml(k.durationText) +
        (k.startOnFirstUse && k.durationMs !== null ? '<div style="font-size:11px;color:#94a3b8">首次起算</div>' : '') + '</td>' +
      '<td>' + escHtml(k.expiresText) + '</td>' +
      '<td>' + escHtml(k.createdText) + '</td>' +
      '<td>' + escHtml(k.note || '-') + '</td>' +
      '<td class="actions">' +
        '<button class="gray" onclick="toggleKey(\\'' + encodeURIComponent(k.key) + '\\')">' +
          (k.disabled ? '启用' : '禁用') + '</button> ' +
        '<button class="danger" onclick="delKey(\\'' + encodeURIComponent(k.key) + '\\')">删除</button>' +
      '</td></tr>';
  }
  $('list').innerHTML = html + '</table></div>';
}

function copyKey(el) {
  navigator.clipboard.writeText(el.textContent).then(() => {
    const t = el.textContent; el.textContent = '已复制 ✓';
    setTimeout(() => el.textContent = t, 800);
  });
}

async function addKeys() {
  const durSel = $('duration').value;
  let durationHours;
  if (durSel === 'forever') durationHours = null;
  else if (durSel === 'custom') durationHours = Number($('customDur').value);
  else durationHours = Number(durSel);

  const usesSel = $('maxUses').value;
  let maxUses;
  if (usesSel === '0') maxUses = null;
  else if (usesSel === 'custom') maxUses = Number($('customUses').value);
  else maxUses = Number(usesSel);

  const body = {
    key: $('customKey').value.trim() || undefined,
    count: Number($('count').value) || 1,
    durationHours,
    note: $('note').value.trim(),
    startOnFirstUse: $('firstUse').checked,
    maxUses,
    autoDownload: $('autoDownload').value || null,
  };
  const r = await fetch('/api/admin/keys', { method:'POST',
    headers:{'Content-Type':'application/json'}, body:JSON.stringify(body) });
  const d = await r.json();
  if (!d.ok) { $('addErr').textContent = d.error; return; }
  $('addErr').textContent = '';
  $('customKey').value = ''; $('note').value = '';
  $('newKeys').textContent = '✅ 新增卡密:\\n' + d.keys.join('\\n');
  refresh();
}

async function delKey(key) {
  if (!confirm('确定删除该卡密？已登录的用户会立即失效。')) return;
  await fetch('/api/admin/keys/delete', { method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({key: decodeURIComponent(key)}) });
  refresh();
}

async function toggleKey(key) {
  await fetch('/api/admin/keys/toggle', { method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({key: decodeURIComponent(key)}) });
  refresh();
}

refresh();
</script></body></html>`;
}

// ---------------------------------------------------------------------------
// 文件访问
// ---------------------------------------------------------------------------

const MIME = {
  '.txt':'text/plain; charset=utf-8', '.md':'text/plain; charset=utf-8',
  '.pdf':'application/pdf', '.png':'image/png', '.jpg':'image/jpeg',
  '.jpeg':'image/jpeg', '.gif':'image/gif', '.webp':'image/webp',
  '.mp4':'video/mp4', '.mp3':'audio/mpeg', '.zip':'application/zip',
  '.json':'application/json; charset=utf-8', '.csv':'text/csv; charset=utf-8',
  '.html':'text/plain; charset=utf-8',
};

function resolveFile(name) {
  const decoded = decodeURIComponent(name);
  if (decoded.includes('/') || decoded.includes('\\') || decoded.includes('..')) return null;
  const full = path.join(FILES_DIR, decoded);
  if (!full.startsWith(FILES_DIR + path.sep)) return null;
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  return full;
}

function serveFile(res, full, download) {
  const ext = path.extname(full).toLowerCase();
  const mime = MIME[ext] || 'application/octet-stream';
  const st = fs.statSync(full);
  const headers = { 'Content-Type': download ? 'application/octet-stream' : mime, 'Content-Length': st.size };
  if (download) headers['Content-Disposition'] =
    `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(full))}`;
  res.writeHead(200, headers);
  fs.createReadStream(full).pipe(res);
}

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  const ip = req.socket.remoteAddress || '?';

  try {
    // ---- 用户端 ----

    if (p === '/' && req.method === 'GET') {
      if (getSession(req, 'user')) return send(res, 302, '', { Location: '/files' });
      return send(res, 200, pageLogin());
    }

    if (p === '/api/login' && req.method === 'POST') {
      if (rateLimited(ip)) return sendJSON(res, 429, { ok:false, error:'尝试过于频繁，请稍后再试' });
      const { key } = await readBody(req);
      if (!key || typeof key !== 'string') return sendJSON(res, 400, { ok:false, error:'请输入卡密' });
      const keys = loadKeys();
      const k = keys.find(x => x.key === key.trim());
      if (!k) return sendJSON(res, 401, { ok:false, error:'卡密不存在' });
      if (k.disabled) return sendJSON(res, 401, { ok:false, error:'该卡密已被禁用' });
      if (!isKeyLoginable(k)) {
        const st = keyStatus(k);
        const msg = st === '已用完' ? '该卡密已使用完毕' : '该卡密已过期';
        return sendJSON(res, 401, { ok:false, error: msg });
      }

      // 首次使用激活计时
      if (!k.activatedAt) {
        k.activatedAt = Date.now();
        if (k.durationMs !== null && k.startOnFirstUse && !k.expiresAt)
          k.expiresAt = k.activatedAt + k.durationMs;
      }

      // 使用次数 +1
      k.usedCount = (k.usedCount || 0) + 1;
      saveKeys(keys);

      const token = createSession('user', k.key);

      // 如果设置了自动下载，登录后跳转到自动下载页
      const redirect = k.autoDownload ? `/get` : '/files';

      return sendJSON(res, 200, { ok:true, redirect }, {
        'Set-Cookie': `token=${token}; HttpOnly; Path=/; Max-Age=${SESSION_TTL/1000}; SameSite=Lax`,
      });
    }

    if (p === '/logout') {
      const cookies = parseCookies(req);
      if (cookies.token) sessions.delete(cookies.token);
      return send(res, 302, '', { Location:'/', 'Set-Cookie':'token=; Path=/; Max-Age=0' });
    }

    if (p === '/files' && req.method === 'GET') {
      const s = getSession(req, 'user');
      if (!s) return send(res, 302, '', { Location:'/' });
      return send(res, 200, pageFiles(s));
    }

    // 自动下载页
    if (p === '/get' && req.method === 'GET') {
      const s = getSession(req, 'user');
      if (!s) return send(res, 302, '', { Location:'/' });
      const k = loadKeys().find(x => x.key === s.key);
      if (!k || !k.autoDownload) return send(res, 302, '', { Location:'/files' });
      const full = resolveFile(k.autoDownload);
      if (!full) return send(res, 404, '<h3 style="font-family:sans-serif">文件不存在，请联系管理员</h3>');
      return send(res, 200, pageAutoDownload(k.autoDownload));
    }

    if ((p.startsWith('/download/') || p.startsWith('/view/')) && req.method === 'GET') {
      const s = getSession(req, 'user');
      if (!s) return send(res, 302, '', { Location:'/' });
      const isDownload = p.startsWith('/download/');
      const name = p.slice(isDownload ? '/download/'.length : '/view/'.length);
      const full = resolveFile(name);
      if (!full) return send(res, 404, '<h3 style="font-family:sans-serif">文件不存在</h3>');
      return serveFile(res, full, isDownload);
    }

    // ---- 管理端 ----

    if (p === '/admin' && req.method === 'GET') {
      return send(res, 200, getSession(req, 'admin') ? pageAdmin() : pageAdminLogin());
    }

    if (p === '/api/admin/login' && req.method === 'POST') {
      if (rateLimited(ip)) return sendJSON(res, 429, { ok:false, error:'尝试过于频繁，请稍后再试' });
      const { password } = await readBody(req);
      const a = Buffer.from(String(password || ''));
      const b = Buffer.from(ADMIN_PASSWORD);
      const match = a.length === b.length && crypto.timingSafeEqual(a, b);
      if (!match) return sendJSON(res, 401, { ok:false, error:'密码错误' });
      const token = createSession('admin', null);
      return sendJSON(res, 200, { ok:true }, {
        'Set-Cookie': `admin_token=${token}; HttpOnly; Path=/; Max-Age=${SESSION_TTL/1000}; SameSite=Lax`,
      });
    }

    if (p === '/admin/logout') {
      const cookies = parseCookies(req);
      if (cookies.admin_token) sessions.delete(cookies.admin_token);
      return send(res, 302, '', { Location:'/admin', 'Set-Cookie':'admin_token=; Path=/; Max-Age=0' });
    }

    // 文件列表（管理员用）
    if (p === '/api/admin/files' && req.method === 'GET') {
      if (!getSession(req, 'admin')) return sendJSON(res, 401, { ok:false, error:'未登录' });
      return sendJSON(res, 200, { ok:true, files: listFiles().map(f => f.name) });
    }

    // 卡密 CRUD
    if (p.startsWith('/api/admin/keys')) {
      if (!getSession(req, 'admin')) return sendJSON(res, 401, { ok:false, error:'未登录' });

      if (p === '/api/admin/keys' && req.method === 'GET') {
        const keys = loadKeys().map(k => ({
          key: k.key,
          note: k.note,
          disabled: k.disabled,
          durationMs: k.durationMs,
          startOnFirstUse: k.startOnFirstUse,
          maxUses: k.maxUses ?? null,
          usedCount: k.usedCount || 0,
          autoDownload: k.autoDownload || null,
          status: keyStatus(k),
          durationText: fmtDuration(k.durationMs),
          expiresText: k.durationMs === null ? '永久'
            : (k.startOnFirstUse && !k.activatedAt) ? '使用后确定'
            : fmtTime(k.expiresAt),
          createdText: fmtTime(k.createdAt),
        })).reverse();
        return sendJSON(res, 200, { ok:true, keys });
      }

      if (p === '/api/admin/keys' && req.method === 'POST') {
        const body = await readBody(req);
        const { key: customKey, note = '', startOnFirstUse = true, autoDownload = null } = body;
        let { count = 1, durationHours, maxUses } = body;
        const durationMs = durationHours === null ? null : Number(durationHours) * 3600000;
        if (durationMs !== null && (!Number.isFinite(durationMs) || durationMs <= 0))
          return sendJSON(res, 400, { ok:false, error:'有效期必须为正数' });
        if (maxUses !== null && maxUses !== undefined && (!Number.isInteger(maxUses) || maxUses < 1))
          return sendJSON(res, 400, { ok:false, error:'使用次数必须为正整数' });
        const resolvedMaxUses = (maxUses === null || maxUses === undefined) ? null : Number(maxUses);

        const keys = loadKeys();
        const created = [];
        if (customKey) {
          const kk = String(customKey).trim();
          if (kk.length < 4) return sendJSON(res, 400, { ok:false, error:'卡密至少 4 个字符' });
          if (keys.some(x => x.key === kk)) return sendJSON(res, 400, { ok:false, error:'该卡密已存在' });
          created.push(kk);
        } else {
          count = Math.min(Math.max(1, Number(count) || 1), 100);
          for (let i = 0; i < count; i++) {
            let kk;
            do { kk = genKey(); } while (keys.some(x => x.key === kk) || created.includes(kk));
            created.push(kk);
          }
        }
        const now = Date.now();
        for (const kk of created) {
          keys.push({
            key: kk,
            note: String(note).slice(0, 100),
            createdAt: now,
            durationMs,
            startOnFirstUse: durationMs === null ? false : !!startOnFirstUse,
            activatedAt: null,
            expiresAt: durationMs === null ? null : (startOnFirstUse ? null : now + durationMs),
            disabled: false,
            maxUses: resolvedMaxUses,
            usedCount: 0,
            autoDownload: autoDownload || null,
          });
        }
        saveKeys(keys);
        return sendJSON(res, 200, { ok:true, keys: created });
      }

      if (p === '/api/admin/keys/delete' && req.method === 'POST') {
        const { key } = await readBody(req);
        const keys = loadKeys();
        const next = keys.filter(x => x.key !== key);
        if (next.length === keys.length) return sendJSON(res, 404, { ok:false, error:'卡密不存在' });
        saveKeys(next);
        for (const [t, s] of sessions) if (s.type === 'user' && s.key === key) sessions.delete(t);
        return sendJSON(res, 200, { ok:true });
      }

      if (p === '/api/admin/keys/toggle' && req.method === 'POST') {
        const { key } = await readBody(req);
        const keys = loadKeys();
        const k = keys.find(x => x.key === key);
        if (!k) return sendJSON(res, 404, { ok:false, error:'卡密不存在' });
        k.disabled = !k.disabled;
        saveKeys(keys);
        if (k.disabled)
          for (const [t, s] of sessions) if (s.type === 'user' && s.key === key) sessions.delete(t);
        return sendJSON(res, 200, { ok:true, disabled: k.disabled });
      }
    }

    send(res, 404, '<h3 style="font-family:sans-serif">404 Not Found</h3>');
  } catch (err) {
    console.error(err);
    send(res, 500, '<h3 style="font-family:sans-serif">服务器错误</h3>');
  }
});

ensureDirs();
server.listen(PORT, () => {
  console.log(`卡密文件系统已启动: http://localhost:${PORT}`);
  console.log(`管理后台:           http://localhost:${PORT}/admin`);
  if (ADMIN_PASSWORD === 'admin123')
    console.log('⚠️  当前使用默认管理员密码 admin123，请通过环境变量 ADMIN_PASSWORD 修改！');
});
