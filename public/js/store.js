// 前台商城逻辑
(function () {
  let products = [];       // 当前所有已上架商品
  let currentCategory = '全部';
  let searchKeyword = '';
  let detailProduct = null; // 详情弹窗中的商品

  // ---------- 购物车（localStorage） ----------
  function getCart() {
    try {
      const c = JSON.parse(localStorage.getItem('cart') || '[]');
      return Array.isArray(c) ? c : [];
    } catch (e) {
      return [];
    }
  }
  function saveCart(cart) {
    localStorage.setItem('cart', JSON.stringify(cart));
    renderCartCount();
  }
  function addToCart(productId, qty) {
    const cart = getCart();
    const item = cart.find(i => i.productId === productId);
    if (item) item.qty += qty;
    else cart.push({ productId, qty });
    saveCart(cart);
    toast('已加入购物车');
  }

  // ---------- 工具 ----------
  const $ = id => document.getElementById(id);
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove('show'), 2200);
  }
  function fmtPrice(n) {
    return Number(n).toFixed(2);
  }
  async function api(url, options) {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '请求失败');
    return data;
  }
  function openModal(id) { $(id).classList.remove('hidden'); }
  function closeModal(id) { $(id).classList.add('hidden'); }

  // ---------- 渲染 ----------
  function renderCartCount() {
    const count = getCart().reduce((s, i) => s + i.qty, 0);
    const el = $('cart-count');
    el.textContent = count > 99 ? '99+' : count;
    el.classList.toggle('hidden', count === 0);
  }

  function renderCategories() {
    const cats = ['全部', ...new Set(products.map(p => p.category).filter(Boolean))];
    const bar = $('category-bar');
    bar.innerHTML = '';
    cats.forEach(cat => {
      const btn = document.createElement('button');
      btn.textContent = cat;
      if (cat === currentCategory) btn.classList.add('active');
      btn.onclick = () => {
        currentCategory = cat;
        renderCategories();
        renderProducts();
      };
      bar.appendChild(btn);
    });
  }

  function filteredProducts() {
    return products.filter(p => {
      if (currentCategory !== '全部' && p.category !== currentCategory) return false;
      if (searchKeyword && !(p.name + p.description).toLowerCase().includes(searchKeyword.toLowerCase())) return false;
      return true;
    });
  }

  function renderProducts() {
    const grid = $('product-grid');
    grid.innerHTML = '';
    const list = filteredProducts();
    $('empty-tip').classList.toggle('hidden', list.length > 0);

    list.forEach(p => {
      const card = document.createElement('div');
      card.className = 'product-card';

      const img = document.createElement('img');
      img.src = p.image;
      img.alt = p.name;
      img.loading = 'lazy';

      const info = document.createElement('div');
      info.className = 'product-info';

      const name = document.createElement('div');
      name.className = 'product-name';
      name.textContent = p.name;

      const desc = document.createElement('div');
      desc.className = 'product-desc';
      desc.textContent = p.description;

      const bottom = document.createElement('div');
      bottom.className = 'product-bottom';

      const price = document.createElement('span');
      price.className = 'price';
      price.textContent = fmtPrice(p.price);

      const btn = document.createElement('button');
      btn.className = 'add-cart-btn';
      if (p.stock > 0) {
        btn.textContent = '加入购物车';
        btn.onclick = e => {
          e.stopPropagation();
          addToCart(p.id, 1);
        };
      } else {
        btn.textContent = '已售罄';
        btn.disabled = true;
      }

      bottom.appendChild(price);
      bottom.appendChild(btn);
      info.appendChild(name);
      info.appendChild(desc);
      info.appendChild(bottom);
      card.appendChild(img);
      card.appendChild(info);
      card.onclick = () => openDetail(p);
      grid.appendChild(card);
    });
  }

  function openDetail(p) {
    detailProduct = p;
    $('detail-img').src = p.image;
    $('detail-img').alt = p.name;
    $('detail-name').textContent = p.name;
    $('detail-price').textContent = fmtPrice(p.price);
    $('detail-stock').textContent = p.stock > 0 ? `库存 ${p.stock} 件` : '已售罄';
    $('detail-desc').textContent = p.description || '暂无描述';
    $('qty-input').value = 1;
    $('detail-add-btn').disabled = p.stock <= 0;
    $('detail-add-btn').textContent = p.stock > 0 ? '加入购物车' : '已售罄';
    openModal('detail-modal');
  }

  // ---------- 购物车弹窗 ----------
  function renderCartModal() {
    const cart = getCart();
    const wrap = $('cart-items');
    wrap.innerHTML = '';
    let total = 0;
    let hasItems = false;

    cart.forEach(item => {
      const p = products.find(x => x.id === item.productId);
      if (!p) return; // 商品已下架
      hasItems = true;
      total += p.price * item.qty;

      const row = document.createElement('div');
      row.className = 'cart-item';

      const img = document.createElement('img');
      img.src = p.image;
      img.alt = p.name;

      const name = document.createElement('div');
      name.className = 'cart-item-name';
      name.textContent = p.name;

      const qtyRow = document.createElement('div');
      qtyRow.className = 'qty-row';
      const minus = document.createElement('button');
      minus.textContent = '−';
      const qtyInput = document.createElement('input');
      qtyInput.type = 'number';
      qtyInput.min = '1';
      qtyInput.value = item.qty;
      const plus = document.createElement('button');
      plus.textContent = '+';

      function setQty(q) {
        q = Math.max(1, Math.min(9999, Math.floor(q) || 1));
        const c = getCart();
        const it = c.find(i => i.productId === item.productId);
        if (it) it.qty = q;
        saveCart(c);
        renderCartModal();
      }
      minus.onclick = () => setQty(item.qty - 1);
      plus.onclick = () => setQty(item.qty + 1);
      qtyInput.onchange = () => setQty(Number(qtyInput.value));

      qtyRow.appendChild(minus);
      qtyRow.appendChild(qtyInput);
      qtyRow.appendChild(plus);

      const price = document.createElement('div');
      price.className = 'cart-item-price';
      price.textContent = '¥' + fmtPrice(p.price * item.qty);

      const remove = document.createElement('button');
      remove.className = 'remove-btn';
      remove.textContent = '×';
      remove.title = '移除';
      remove.onclick = () => {
        saveCart(getCart().filter(i => i.productId !== item.productId));
        renderCartModal();
      };

      row.appendChild(img);
      row.appendChild(name);
      row.appendChild(qtyRow);
      row.appendChild(price);
      row.appendChild(remove);
      wrap.appendChild(row);
    });

    $('cart-empty').classList.toggle('hidden', hasItems);
    $('cart-total-row').classList.toggle('hidden', !hasItems);
    $('checkout-btn').classList.toggle('hidden', !hasItems);
    $('cart-total').textContent = fmtPrice(total);
  }

  // ---------- 结算 ----------
  function validCartItems() {
    return getCart().filter(i => products.some(p => p.id === i.productId));
  }

  async function submitOrder(e) {
    e.preventDefault();
    const items = validCartItems();
    if (items.length === 0) {
      toast('购物车是空的');
      return;
    }
    const btn = $('submit-order-btn');
    btn.disabled = true;
    try {
      const data = await api('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer: {
            name: $('co-name').value,
            phone: $('co-phone').value,
            address: $('co-address').value,
            note: $('co-note').value
          },
          items
        })
      });
      saveCart([]);
      closeModal('checkout-modal');
      $('checkout-form').reset();
      toast(`下单成功！订单号 #${data.orderId}，合计 ¥${fmtPrice(data.total)}`);
      await loadProducts(); // 刷新库存
    } catch (err) {
      toast(err.message);
      await loadProducts();
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- 初始化 ----------
  async function loadProducts() {
    products = await api('/api/products');
    renderCategories();
    renderProducts();
  }

  async function loadShopName() {
    try {
      const { shopName } = await api('/api/shop');
      $('shop-name').textContent = shopName;
      document.title = shopName;
    } catch (e) { /* 使用默认名称 */ }
  }

  function bindEvents() {
    $('search-btn').onclick = () => {
      searchKeyword = $('search-input').value.trim();
      renderProducts();
    };
    $('search-input').addEventListener('keydown', e => {
      if (e.key === 'Enter') $('search-btn').click();
    });

    $('cart-btn').onclick = () => {
      renderCartModal();
      openModal('cart-modal');
    };

    // 关闭按钮和遮罩点击
    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.onclick = () => closeModal(btn.dataset.close);
    });
    document.querySelectorAll('.modal-mask').forEach(mask => {
      mask.addEventListener('click', e => {
        if (e.target === mask) mask.classList.add('hidden');
      });
    });

    // 详情弹窗数量与加购
    $('qty-minus').onclick = () => {
      $('qty-input').value = Math.max(1, Number($('qty-input').value) - 1);
    };
    $('qty-plus').onclick = () => {
      $('qty-input').value = Math.min(9999, Number($('qty-input').value) + 1);
    };
    $('detail-add-btn').onclick = () => {
      if (!detailProduct) return;
      const qty = Math.max(1, Math.min(9999, Math.floor(Number($('qty-input').value)) || 1));
      addToCart(detailProduct.id, qty);
      closeModal('detail-modal');
    };

    $('checkout-btn').onclick = () => {
      const items = validCartItems();
      if (items.length === 0) {
        toast('购物车是空的');
        return;
      }
      let total = 0;
      items.forEach(i => {
        const p = products.find(x => x.id === i.productId);
        total += p.price * i.qty;
      });
      $('checkout-total').textContent = fmtPrice(total);
      closeModal('cart-modal');
      openModal('checkout-modal');
    };

    $('checkout-form').addEventListener('submit', submitOrder);
  }

  bindEvents();
  renderCartCount();
  loadShopName();
  loadProducts().catch(() => {
    $('empty-tip').textContent = '加载商品失败，请刷新重试';
    $('empty-tip').classList.remove('hidden');
  });
})();
