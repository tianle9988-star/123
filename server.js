const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const { load, save, hashPassword } = require('./lib/db');
const auth = require('./lib/auth');

const app = express();
const PORT = process.env.PORT || 3000;

const UPLOAD_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---------- 图片上传配置 ----------
// 不允许上传 SVG：SVG 可内嵌脚本，直接打开图片地址时会在网站域名下执行
const ALLOWED_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename(req, file, cb) {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, crypto.randomBytes(12).toString('hex') + ext);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024 }, // 最大 5MB
  fileFilter(req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) return cb(new Error('只支持 jpg/png/gif/webp 格式的图片'));
    cb(null, true);
  }
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR));

// ---------- 工具函数 ----------
function publicProduct(p) {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    price: p.price,
    stock: p.stock,
    category: p.category,
    image: p.image
  };
}

// 校验商品字段，返回错误信息或 null
function validateProductInput(body) {
  const name = (body.name || '').trim();
  if (!name) return '商品名称不能为空';
  if (name.length > 100) return '商品名称过长';
  const price = Number(body.price);
  if (!Number.isFinite(price) || price < 0) return '价格必须是不小于 0 的数字';
  const stock = Number(body.stock);
  if (!Number.isInteger(stock) || stock < 0) return '库存必须是不小于 0 的整数';
  if ((body.description || '').length > 2000) return '商品描述过长';
  if ((body.category || '').length > 50) return '分类名称过长';
  return null;
}

// 删除已上传的商品图片（只允许删 uploads 目录内的文件）
function deleteUploadedImage(imagePath) {
  if (!imagePath || !imagePath.startsWith('/uploads/')) return;
  const filename = path.basename(imagePath);
  const full = path.join(UPLOAD_DIR, filename);
  if (fs.existsSync(full)) {
    try { fs.unlinkSync(full); } catch (e) { /* 忽略删除失败 */ }
  }
}

// ---------- 前台接口 ----------

// 店铺信息
app.get('/api/shop', (req, res) => {
  const db = load();
  res.json({ shopName: db.settings.shopName });
});

// 商品列表（只返回已上架的）
app.get('/api/products', (req, res) => {
  const db = load();
  res.json(db.products.filter(p => p.active).map(publicProduct));
});

// 商品详情
app.get('/api/products/:id', (req, res) => {
  const db = load();
  const p = db.products.find(x => x.id === Number(req.params.id) && x.active);
  if (!p) return res.status(404).json({ error: '商品不存在或已下架' });
  res.json(publicProduct(p));
});

// 下单
app.post('/api/orders', (req, res) => {
  const db = load();
  const { customer, items } = req.body || {};

  if (!customer || !(customer.name || '').trim()) return res.status(400).json({ error: '请填写收货人姓名' });
  if (!(customer.phone || '').trim()) return res.status(400).json({ error: '请填写联系电话' });
  if (!(customer.address || '').trim()) return res.status(400).json({ error: '请填写收货地址' });
  if ([customer.name, customer.phone, customer.address, customer.note || ''].some(v => String(v).length > 500)) {
    return res.status(400).json({ error: '填写内容过长' });
  }
  if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: '购物车是空的' });
  if (items.length > 100) return res.status(400).json({ error: '单笔订单商品种类过多' });

  // 校验每一项并检查库存
  const orderItems = [];
  for (const item of items) {
    const qty = Number(item.qty);
    if (!Number.isInteger(qty) || qty <= 0 || qty > 9999) {
      return res.status(400).json({ error: '商品数量不正确' });
    }
    const p = db.products.find(x => x.id === Number(item.productId) && x.active);
    if (!p) return res.status(400).json({ error: '有商品已下架，请刷新后重试' });
    if (p.stock < qty) return res.status(400).json({ error: `「${p.name}」库存不足（剩余 ${p.stock} 件）` });
    orderItems.push({ productId: p.id, name: p.name, price: p.price, qty });
  }

  // 扣减库存
  for (const item of orderItems) {
    const p = db.products.find(x => x.id === item.productId);
    p.stock -= item.qty;
  }

  const total = orderItems.reduce((sum, i) => sum + i.price * i.qty, 0);
  const order = {
    id: db.nextOrderId++,
    items: orderItems,
    total: Math.round(total * 100) / 100,
    customer: {
      name: String(customer.name).trim(),
      phone: String(customer.phone).trim(),
      address: String(customer.address).trim(),
      note: String(customer.note || '').trim()
    },
    status: '待处理',
    createdAt: new Date().toISOString()
  };
  db.orders.push(order);
  save();
  res.json({ ok: true, orderId: order.id, total: order.total });
});

// ---------- 后台接口 ----------

// 登录
app.post('/api/admin/login', (req, res) => {
  const ip = req.ip || 'unknown';
  if (auth.isLocked(ip)) {
    return res.status(429).json({ error: '失败次数过多，请 10 分钟后再试' });
  }
  const db = load();
  const password = String((req.body || {}).password || '');
  const hash = hashPassword(password, db.settings.passwordSalt);
  const expected = Buffer.from(db.settings.passwordHash, 'hex');
  const actual = Buffer.from(hash, 'hex');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    auth.recordFail(ip);
    return res.status(401).json({ error: '密码错误' });
  }
  auth.clearFails(ip);
  const token = auth.createSession();
  res.setHeader('Set-Cookie', `admin_token=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${12 * 3600}`);
  res.json({ ok: true });
});

// 退出登录
app.post('/api/admin/logout', (req, res) => {
  auth.destroySession(auth.getTokenFromRequest(req));
  res.setHeader('Set-Cookie', 'admin_token=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
  res.json({ ok: true });
});

// 检查登录状态
app.get('/api/admin/me', (req, res) => {
  res.json({ loggedIn: auth.isValidSession(auth.getTokenFromRequest(req)) });
});

// 商品列表（含已下架）
app.get('/api/admin/products', auth.requireAdmin, (req, res) => {
  const db = load();
  res.json([...db.products].sort((a, b) => b.id - a.id));
});

// 新增商品
app.post('/api/admin/products', auth.requireAdmin, upload.single('image'), (req, res) => {
  const db = load();
  const err = validateProductInput(req.body);
  if (err) {
    if (req.file) deleteUploadedImage('/uploads/' + req.file.filename);
    return res.status(400).json({ error: err });
  }
  const product = {
    id: db.nextProductId++,
    name: req.body.name.trim(),
    description: (req.body.description || '').trim(),
    price: Math.round(Number(req.body.price) * 100) / 100,
    stock: Number(req.body.stock),
    category: (req.body.category || '').trim(),
    image: req.file ? '/uploads/' + req.file.filename : '/img/placeholder.svg',
    active: req.body.active !== 'false',
    createdAt: new Date().toISOString()
  };
  db.products.push(product);
  save();
  res.json(product);
});

// 修改商品
app.put('/api/admin/products/:id', auth.requireAdmin, upload.single('image'), (req, res) => {
  const db = load();
  const p = db.products.find(x => x.id === Number(req.params.id));
  if (!p) {
    if (req.file) deleteUploadedImage('/uploads/' + req.file.filename);
    return res.status(404).json({ error: '商品不存在' });
  }
  const err = validateProductInput(req.body);
  if (err) {
    if (req.file) deleteUploadedImage('/uploads/' + req.file.filename);
    return res.status(400).json({ error: err });
  }
  p.name = req.body.name.trim();
  p.description = (req.body.description || '').trim();
  p.price = Math.round(Number(req.body.price) * 100) / 100;
  p.stock = Number(req.body.stock);
  p.category = (req.body.category || '').trim();
  if (req.body.active !== undefined) p.active = req.body.active !== 'false';
  if (req.file) {
    deleteUploadedImage(p.image);
    p.image = '/uploads/' + req.file.filename;
  }
  save();
  res.json(p);
});

// 上架 / 下架
app.post('/api/admin/products/:id/toggle', auth.requireAdmin, (req, res) => {
  const db = load();
  const p = db.products.find(x => x.id === Number(req.params.id));
  if (!p) return res.status(404).json({ error: '商品不存在' });
  p.active = !p.active;
  save();
  res.json(p);
});

// 删除商品
app.delete('/api/admin/products/:id', auth.requireAdmin, (req, res) => {
  const db = load();
  const idx = db.products.findIndex(x => x.id === Number(req.params.id));
  if (idx === -1) return res.status(404).json({ error: '商品不存在' });
  deleteUploadedImage(db.products[idx].image);
  db.products.splice(idx, 1);
  save();
  res.json({ ok: true });
});

// 订单列表
app.get('/api/admin/orders', auth.requireAdmin, (req, res) => {
  const db = load();
  res.json([...db.orders].sort((a, b) => b.id - a.id));
});

// 修改订单状态
const ORDER_STATUSES = ['待处理', '已发货', '已完成', '已取消'];
app.put('/api/admin/orders/:id', auth.requireAdmin, (req, res) => {
  const db = load();
  const order = db.orders.find(x => x.id === Number(req.params.id));
  if (!order) return res.status(404).json({ error: '订单不存在' });
  const status = (req.body || {}).status;
  if (!ORDER_STATUSES.includes(status)) return res.status(400).json({ error: '订单状态不正确' });
  order.status = status;
  save();
  res.json(order);
});

// 修改设置（店铺名称 / 管理员密码）
app.put('/api/admin/settings', auth.requireAdmin, (req, res) => {
  const db = load();
  const { shopName, newPassword } = req.body || {};
  if (shopName !== undefined) {
    const name = String(shopName).trim();
    if (!name) return res.status(400).json({ error: '店铺名称不能为空' });
    if (name.length > 50) return res.status(400).json({ error: '店铺名称过长' });
    db.settings.shopName = name;
  }
  if (newPassword !== undefined) {
    const pw = String(newPassword);
    if (pw.length < 6) return res.status(400).json({ error: '新密码至少 6 位' });
    if (pw.length > 100) return res.status(400).json({ error: '新密码过长' });
    const salt = crypto.randomBytes(16).toString('hex');
    db.settings.passwordSalt = salt;
    db.settings.passwordHash = hashPassword(pw, salt);
  }
  save();
  res.json({ ok: true, shopName: db.settings.shopName });
});

// ---------- 错误处理 ----------
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: '图片不能超过 5MB' });
  }
  if (err && err.message && err.message.startsWith('只支持')) {
    return res.status(400).json({ error: err.message });
  }
  console.error(err);
  res.status(500).json({ error: '服务器内部错误' });
});

app.listen(PORT, () => {
  console.log(`购物网站已启动：http://localhost:${PORT}`);
  console.log(`后台管理入口：http://localhost:${PORT}/admin.html （默认密码 admin123）`);
});
