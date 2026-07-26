// 后台管理逻辑
(function () {
  const $ = id => document.getElementById(id);
  let editingId = null; // 正在编辑的商品 id，null 表示新增

  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  async function api(url, options) {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      showLogin();
      throw new Error(data.error || '请先登录');
    }
    if (!res.ok) throw new Error(data.error || '请求失败');
    return data;
  }

  function fmtPrice(n) { return Number(n).toFixed(2); }
  function fmtTime(iso) {
    const d = new Date(iso);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function showLogin() {
    $('login-page').classList.remove('hidden');
    $('admin-page').classList.add('hidden');
  }
  function showAdmin() {
    $('login-page').classList.add('hidden');
    $('admin-page').classList.remove('hidden');
    loadProducts().catch(e => toast(e.message));
    loadOrders().catch(e => toast(e.message));
    loadSettings();
  }

  // ---------- 登录 ----------
  $('login-form').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: $('login-password').value })
      });
      $('login-password').value = '';
      showAdmin();
    } catch (err) {
      toast(err.message);
    }
  });

  $('logout-btn').onclick = async () => {
    try { await api('/api/admin/logout', { method: 'POST' }); } catch (e) { /* 忽略 */ }
    showLogin();
  };
  $('back-to-shop').onclick = () => { location.href = '/'; };

  // ---------- 标签页切换 ----------
  document.querySelectorAll('.admin-sidebar nav button[data-tab]').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.admin-sidebar nav button[data-tab]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      ['products', 'orders', 'settings'].forEach(t => {
        $('tab-' + t).classList.toggle('hidden', t !== btn.dataset.tab);
      });
      if (btn.dataset.tab === 'orders') loadOrders().catch(e => toast(e.message));
      if (btn.dataset.tab === 'products') loadProducts().catch(e => toast(e.message));
    };
  });

  // ---------- 商品管理 ----------
  async function loadProducts() {
    const list = await api('/api/admin/products');
    const tbody = $('product-tbody');
    tbody.innerHTML = '';
    $('product-empty').classList.toggle('hidden', list.length > 0);

    list.forEach(p => {
      const tr = document.createElement('tr');

      const tdImg = document.createElement('td');
      const img = document.createElement('img');
      img.className = 'thumb';
      img.src = p.image;
      img.alt = p.name;
      tdImg.appendChild(img);

      const tdName = document.createElement('td');
      tdName.textContent = p.name;

      const tdCat = document.createElement('td');
      tdCat.textContent = p.category || '—';

      const tdPrice = document.createElement('td');
      tdPrice.textContent = '¥' + fmtPrice(p.price);

      const tdStock = document.createElement('td');
      tdStock.textContent = p.stock;
      if (p.stock === 0) tdStock.className = 'stock-zero';

      const tdStatus = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = 'badge ' + (p.active ? 'badge-on' : 'badge-off');
      badge.textContent = p.active ? '已上架' : '已下架';
      tdStatus.appendChild(badge);

      const tdActions = document.createElement('td');
      const actions = document.createElement('div');
      actions.className = 'table-actions';

      const editBtn = document.createElement('button');
      editBtn.className = 'btn btn-outline btn-sm';
      editBtn.textContent = '编辑';
      editBtn.onclick = () => openProductModal(p);

      const toggleBtn = document.createElement('button');
      toggleBtn.className = 'btn btn-outline btn-sm';
      toggleBtn.textContent = p.active ? '下架' : '上架';
      toggleBtn.onclick = async () => {
        try {
          await api(`/api/admin/products/${p.id}/toggle`, { method: 'POST' });
          toast(p.active ? '已下架' : '已上架');
          loadProducts();
        } catch (err) { toast(err.message); }
      };

      const delBtn = document.createElement('button');
      delBtn.className = 'btn btn-danger-outline btn-sm';
      delBtn.textContent = '删除';
      delBtn.onclick = async () => {
        if (!confirm(`确定要删除「${p.name}」吗？此操作不可恢复。`)) return;
        try {
          await api(`/api/admin/products/${p.id}`, { method: 'DELETE' });
          toast('已删除');
          loadProducts();
        } catch (err) { toast(err.message); }
      };

      actions.appendChild(editBtn);
      actions.appendChild(toggleBtn);
      actions.appendChild(delBtn);
      tdActions.appendChild(actions);

      tr.appendChild(tdImg);
      tr.appendChild(tdName);
      tr.appendChild(tdCat);
      tr.appendChild(tdPrice);
      tr.appendChild(tdStock);
      tr.appendChild(tdStatus);
      tr.appendChild(tdActions);
      tbody.appendChild(tr);
    });
  }

  function openProductModal(p) {
    editingId = p ? p.id : null;
    $('product-modal-title').textContent = p ? '编辑商品' : '上架新商品';
    $('p-name').value = p ? p.name : '';
    $('p-price').value = p ? p.price : '';
    $('p-stock').value = p ? p.stock : '';
    $('p-category').value = p ? p.category : '';
    $('p-description').value = p ? p.description : '';
    $('p-active').checked = p ? p.active : true;
    $('p-image').value = '';
    const preview = $('p-image-preview');
    if (p && p.image) {
      preview.src = p.image;
      preview.classList.remove('hidden');
    } else {
      preview.classList.add('hidden');
    }
    $('product-modal').classList.remove('hidden');
  }

  $('add-product-btn').onclick = () => openProductModal(null);

  $('p-image').addEventListener('change', () => {
    const file = $('p-image').files[0];
    const preview = $('p-image-preview');
    if (file) {
      preview.src = URL.createObjectURL(file);
      preview.classList.remove('hidden');
    }
  });

  $('product-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('product-save-btn');
    btn.disabled = true;
    try {
      const fd = new FormData();
      fd.append('name', $('p-name').value);
      fd.append('price', $('p-price').value);
      fd.append('stock', $('p-stock').value);
      fd.append('category', $('p-category').value);
      fd.append('description', $('p-description').value);
      fd.append('active', $('p-active').checked ? 'true' : 'false');
      const file = $('p-image').files[0];
      if (file) fd.append('image', file);

      if (editingId === null) {
        await api('/api/admin/products', { method: 'POST', body: fd });
        toast('商品已上架');
      } else {
        await api(`/api/admin/products/${editingId}`, { method: 'PUT', body: fd });
        toast('商品已更新');
      }
      $('product-modal').classList.add('hidden');
      loadProducts();
    } catch (err) {
      toast(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- 订单管理 ----------
  const STATUS_BADGE = {
    '待处理': 'badge-pending',
    '已发货': 'badge-shipped',
    '已完成': 'badge-done',
    '已取消': 'badge-cancel'
  };
  const ORDER_STATUSES = ['待处理', '已发货', '已完成', '已取消'];

  async function loadOrders() {
    const list = await api('/api/admin/orders');
    const tbody = $('order-tbody');
    tbody.innerHTML = '';
    $('order-empty').classList.toggle('hidden', list.length > 0);

    list.forEach(o => {
      const tr = document.createElement('tr');

      const tdId = document.createElement('td');
      tdId.textContent = '#' + o.id;

      const tdItems = document.createElement('td');
      const itemsDiv = document.createElement('div');
      itemsDiv.className = 'order-items';
      o.items.forEach(i => {
        const line = document.createElement('div');
        line.textContent = `${i.name} × ${i.qty}`;
        itemsDiv.appendChild(line);
      });
      tdItems.appendChild(itemsDiv);

      const tdTotal = document.createElement('td');
      tdTotal.textContent = '¥' + fmtPrice(o.total);

      const tdCustomer = document.createElement('td');
      const custDiv = document.createElement('div');
      custDiv.className = 'order-items';
      [`${o.customer.name}  ${o.customer.phone}`, o.customer.address,
       o.customer.note ? '备注：' + o.customer.note : ''].filter(Boolean).forEach(t => {
        const line = document.createElement('div');
        line.textContent = t;
        line.style.whiteSpace = 'normal';
        custDiv.appendChild(line);
      });
      tdCustomer.appendChild(custDiv);

      const tdTime = document.createElement('td');
      tdTime.textContent = fmtTime(o.createdAt);
      tdTime.style.whiteSpace = 'nowrap';

      const tdStatus = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = 'badge ' + (STATUS_BADGE[o.status] || 'badge-off');
      badge.textContent = o.status;
      tdStatus.appendChild(badge);

      const tdActions = document.createElement('td');
      const select = document.createElement('select');
      ORDER_STATUSES.forEach(s => {
        const opt = document.createElement('option');
        opt.value = s;
        opt.textContent = s;
        if (s === o.status) opt.selected = true;
        select.appendChild(opt);
      });
      select.onchange = async () => {
        try {
          await api(`/api/admin/orders/${o.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: select.value })
          });
          toast('订单状态已更新');
          loadOrders();
        } catch (err) {
          toast(err.message);
          loadOrders();
        }
      };
      tdActions.appendChild(select);

      tr.appendChild(tdId);
      tr.appendChild(tdItems);
      tr.appendChild(tdTotal);
      tr.appendChild(tdCustomer);
      tr.appendChild(tdTime);
      tr.appendChild(tdStatus);
      tr.appendChild(tdActions);
      tbody.appendChild(tr);
    });
  }

  $('refresh-orders-btn').onclick = () => {
    loadOrders().then(() => toast('已刷新')).catch(e => toast(e.message));
  };

  // ---------- 设置 ----------
  async function loadSettings() {
    try {
      const { shopName } = await api('/api/shop');
      $('set-shopname').value = shopName;
    } catch (e) { /* 忽略 */ }
  }

  $('shopname-form').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shopName: $('set-shopname').value })
      });
      toast('店铺名称已保存');
    } catch (err) { toast(err.message); }
  });

  $('password-form').addEventListener('submit', async e => {
    e.preventDefault();
    const pw = $('set-password').value;
    const pw2 = $('set-password2').value;
    if (pw !== pw2) {
      toast('两次输入的密码不一致');
      return;
    }
    try {
      await api('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword: pw })
      });
      toast('密码已修改');
      $('password-form').reset();
    } catch (err) { toast(err.message); }
  });

  // ---------- 弹窗关闭 ----------
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.onclick = () => $(btn.dataset.close).classList.add('hidden');
  });
  document.querySelectorAll('.modal-mask').forEach(mask => {
    mask.addEventListener('click', e => {
      if (e.target === mask) mask.classList.add('hidden');
    });
  });

  // ---------- 初始化：检查登录状态 ----------
  (async function init() {
    try {
      const { loggedIn } = await api('/api/admin/me');
      if (loggedIn) showAdmin();
      else showLogin();
    } catch (e) {
      showLogin();
    }
  })();
})();
