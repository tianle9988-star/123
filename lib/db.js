// 简单的 JSON 文件数据库
// 数据保存在 data/db.json，写入时先写临时文件再重命名，避免写一半损坏
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function seedData() {
  const salt = crypto.randomBytes(16).toString('hex');
  return {
    settings: {
      shopName: '我的小店',
      passwordSalt: salt,
      // 默认管理员密码：admin123（请登录后台后尽快修改）
      passwordHash: hashPassword('admin123', salt)
    },
    nextProductId: 5,
    nextOrderId: 1,
    products: [
      {
        id: 1,
        name: '经典白色T恤',
        description: '100% 纯棉，舒适透气，简约百搭。',
        price: 59.0,
        stock: 100,
        category: '服饰',
        image: '/img/sample-tshirt.svg',
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      },
      {
        id: 2,
        name: '无线蓝牙耳机',
        description: '高清音质，超长续航，支持降噪。',
        price: 199.0,
        stock: 50,
        category: '数码',
        image: '/img/sample-earbuds.svg',
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      },
      {
        id: 3,
        name: '保温水杯 500ml',
        description: '316 不锈钢内胆，24 小时保温保冷。',
        price: 89.0,
        stock: 80,
        category: '生活',
        image: '/img/sample-bottle.svg',
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      },
      {
        id: 4,
        name: '手冲咖啡豆 250g',
        description: '中度烘焙，坚果与巧克力风味。',
        price: 68.0,
        stock: 60,
        category: '食品',
        image: '/img/sample-coffee.svg',
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      }
    ],
    orders: []
  };
}

let db = null;

function load() {
  if (db) return db;
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } else {
    db = seedData();
    save();
  }
  return db;
}

function save() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
}

module.exports = { load, save, hashPassword };
