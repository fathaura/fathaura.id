const { getSettingsMap, getWibParts } = require('./supabase-admin');
const shopee = require('./marketplace-shopee');
const tiktok = require('./marketplace-tiktok');

async function ensureValidToken(supabase, platform) {
  const { data: conn, error } = await supabase
    .from('marketplace_connections')
    .select('*')
    .eq('platform', platform)
    .maybeSingle();

  if (error || !conn || conn.status !== 'connected' || !conn.access_token) {
    return null;
  }

  const expiresAt = conn.token_expires_at ? new Date(conn.token_expires_at).getTime() : 0;
  const needsRefresh = !expiresAt || (expiresAt - Date.now() < 10 * 60 * 1000);

  if (!needsRefresh) return conn;
  if (!conn.refresh_token) return conn;

  try {
    if (platform === 'shopee') {
      const refreshed = await shopee.refreshAccessToken(conn.refresh_token, conn.shop_id);
      const nextExp = new Date(Date.now() + (Number(refreshed.expire_in || 14400) * 1000)).toISOString();
      const updates = {
        access_token: refreshed.access_token,
        refresh_token: refreshed.refresh_token || conn.refresh_token,
        token_expires_at: nextExp,
        last_error: '',
        updated_at: new Date().toISOString()
      };
      await supabase.from('marketplace_connections').update(updates).eq('platform', 'shopee');
      return { ...conn, ...updates };
    }

    if (platform === 'tiktok') {
      const refreshed = await tiktok.refreshAccessToken(conn.refresh_token);
      const nextExp = refreshed.access_token_expire_in
        ? new Date(Number(refreshed.access_token_expire_in) * 1000).toISOString()
        : new Date(Date.now() + 6 * 3600 * 1000).toISOString();
      const updates = {
        access_token: refreshed.access_token,
        refresh_token: refreshed.refresh_token || conn.refresh_token,
        token_expires_at: nextExp,
        last_error: '',
        updated_at: new Date().toISOString()
      };
      await supabase.from('marketplace_connections').update(updates).eq('platform', 'tiktok');
      return { ...conn, ...updates };
    }
  } catch (err) {
    await supabase
      .from('marketplace_connections')
      .update({ last_error: `Refresh token gagal: ${err.message}`, updated_at: new Date().toISOString() })
      .eq('platform', platform);
    throw err;
  }

  return conn;
}

function buildSkuResolver(mappings, products) {
  const prodBySkuLower = {};
  (products || []).forEach(p => {
    prodBySkuLower[String(p.sku || '').trim().toLowerCase()] = p.sku;
  });

  const mapByExtId = {};
  const mapByExtSku = {};
  (mappings || []).forEach(m => {
    if (m.web_sku) {
      mapByExtId[`${m.platform}:${m.external_product_id}:${m.external_model_id || ''}`] = m.web_sku;
      if (m.external_sku) {
        mapByExtSku[`${m.platform}:${String(m.external_sku).trim().toLowerCase()}`] = m.web_sku;
      }
    }
  });

  return function resolve(platform, extProdId, extModelId, extSku, extName) {
    const idKey = `${platform}:${extProdId || ''}:${extModelId || ''}`;
    if (mapByExtId[idKey]) return mapByExtId[idKey];

    const skuLower = String(extSku || '').trim().toLowerCase();
    if (skuLower && mapByExtSku[`${platform}:${skuLower}`]) {
      return mapByExtSku[`${platform}:${skuLower}`];
    }
    if (skuLower && prodBySkuLower[skuLower]) {
      return prodBySkuLower[skuLower];
    }

    const nameLower = String(extName || '').trim().toLowerCase();
    if (nameLower) {
      for (const p of (products || [])) {
        const pName = String(p.nama || '').trim().toLowerCase();
        const pSku = String(p.sku || '').trim().toLowerCase();
        if ((pName && (nameLower.includes(pName) || pName.includes(nameLower))) || (pSku && nameLower.includes(pSku))) {
          return p.sku;
        }
      }
    }
    return extSku || '-';
  };
}

function splitProportions(items, totalKotor, totalAdmin, totalBersih) {
  const sumWeight = items.reduce((acc, it) => acc + Math.max(1, it.lineKotor), 0);
  let remKotor = Math.round(totalKotor);
  let remAdmin = Math.round(totalAdmin);
  let remBersih = Math.round(totalBersih);

  return items.map((it, idx) => {
    const isLast = idx === items.length - 1;
    const ratio = sumWeight > 0 ? Math.max(1, it.lineKotor) / sumWeight : 1 / items.length;
    const k = isLast ? remKotor : Math.round(totalKotor * ratio);
    const a = isLast ? remAdmin : Math.round(totalAdmin * ratio);
    const b = isLast ? remBersih : Math.round(totalBersih * ratio);
    remKotor -= k;
    remAdmin -= a;
    remBersih -= b;
    return { ...it, kotor: Math.max(0, k), admin: Math.max(0, a), bersih: Math.max(0, b) };
  });
}

async function indexExistingOrders(supabase) {
  const { data } = await supabase
    .from('transactions')
    .select('id, ket, admin, kotor, bersih')
    .ilike('ket', '%#%');

  const byOrderId = {};
  (data || []).forEach(row => {
    const match = String(row.ket || '').match(/#([A-Za-z0-9_-]+)/);
    if (match) {
      const oid = match[1];
      if (!byOrderId[oid]) byOrderId[oid] = [];
      byOrderId[oid].push(row);
    }
  });
  return byOrderId;
}

async function syncShopeeOrders(supabase, opts = {}) {
  const conn = await ensureValidToken(supabase, 'shopee');
  if (!conn) return { platform: 'shopee', connected: false, inserted: 0, updated: 0, skipped: 0 };

  const settings = await getSettingsMap(supabase);
  const days = Number(opts.days || settings.MP_SYNC_DAYS || 7);
  const nowSec = Math.floor(Date.now() / 1000);
  const fromSec = nowSec - Math.min(14, Math.max(1, days)) * 86400;

  let orderSnList = [];
  if (opts.orderSn) {
    orderSnList = [String(opts.orderSn)];
  } else {
    let cursor = '';
    let more = true;
    while (more && orderSnList.length < 200) {
      const listRes = await shopee.getOrderList(conn.access_token, conn.shop_id, fromSec, nowSec, cursor);
      const batch = (listRes.order_list || []).map(o => o.order_sn);
      orderSnList.push(...batch);
      more = Boolean(listRes.more);
      cursor = listRes.next_cursor || '';
      if (!cursor) break;
    }
  }

  if (orderSnList.length === 0) {
    await supabase.from('marketplace_connections').update({ last_sync_at: new Date().toISOString(), last_error: '' }).eq('platform', 'shopee');
    return { platform: 'shopee', connected: true, inserted: 0, updated: 0, skipped: 0, stockDelta: {} };
  }

  const [existingByOrder, prodRes, mapRes] = await Promise.all([
    indexExistingOrders(supabase),
    supabase.from('products').select('sku, nama, stok_gudang'),
    supabase.from('marketplace_sku_mappings').select('*').eq('platform', 'shopee')
  ]);
  const resolveSku = buildSkuResolver(mapRes.data, prodRes.data);

  const toInsert = [];
  const stockDelta = {};
  let updatedCount = 0;
  let skippedCount = 0;

  // Fetch order details in chunks of 50
  for (let i = 0; i < orderSnList.length; i += 50) {
    const chunk = orderSnList.slice(i, i + 50);
    const details = await shopee.getOrderDetail(conn.access_token, conn.shop_id, chunk);

    for (const ord of details) {
      const status = String(ord.order_status || '').toUpperCase();
      if (['UNPAID', 'CANCELLED', 'IN_CANCEL'].includes(status)) {
        skippedCount++;
        continue;
      }

      const orderSn = String(ord.order_sn);
      const existingRows = existingByOrder[orderSn] || [];
      const hasEstimatedOnly = existingRows.length > 0 && existingRows.some(r => String(r.ket || '').includes('[EST]'));

      if (existingRows.length > 0 && !hasEstimatedOnly) {
        skippedCount++;
        continue;
      }

      const escrowRes = await shopee.getEscrowDetail(conn.access_token, conn.shop_id, orderSn);
      const income = escrowRes && escrowRes.order_income ? escrowRes.order_income : null;

      const rawItems = (ord.item_list || []).map(it => {
        const qty = Number(it.model_quantity_purchased) || 1;
        const unitPrice = Number(it.model_discounted_price ?? it.model_original_price ?? 0);
        return {
          sku: resolveSku('shopee', it.item_id, it.model_id, it.model_sku || it.item_sku, it.item_name),
          qty,
          lineKotor: unitPrice * qty
        };
      });
      if (rawItems.length === 0) { skippedCount++; continue; }

      const itemsSumKotor = rawItems.reduce((s, it) => s + it.lineKotor, 0);
      let kotor = itemsSumKotor || Number(ord.total_amount) || 0;
      let admin = 0;
      let bersih = kotor;
      let isEstimated = true;

      if (income) {
        const escrowAmt = Number(income.escrow_amount) || 0;
        const sellingPrice = Number(income.order_selling_price || income.original_price || itemsSumKotor || kotor);
        const feeSum =
          Math.abs(Number(income.commission_fee) || 0) +
          Math.abs(Number(income.service_fee) || 0) +
          Math.abs(Number(income.seller_transaction_fee) || 0) +
          Math.abs(Number(income.credit_card_transaction_fee) || 0) +
          Math.abs(Number(income.voucher_from_seller) || 0);

        if (escrowAmt > 0 && sellingPrice > 0) {
          kotor = sellingPrice;
          bersih = escrowAmt;
          admin = Math.max(0, kotor - bersih);
          isEstimated = false;
        } else if (feeSum > 0 && sellingPrice > 0) {
          kotor = sellingPrice;
          admin = feeSum;
          bersih = Math.max(0, kotor - admin);
          isEstimated = false;
        }
      }

      const splitItems = splitProportions(rawItems, kotor, admin, bersih);
      const ket = isEstimated ? `Shopee #${orderSn} [EST]` : `Shopee #${orderSn}`;

      if (hasEstimatedOnly && !isEstimated) {
        // Update existing estimated rows with real settlement
        for (let idx = 0; idx < existingRows.length; idx++) {
          const targetRow = existingRows[idx];
          const matchedItem = splitItems[idx] || splitItems[0];
          await supabase.from('transactions').update({
            kotor: matchedItem.kotor,
            admin: matchedItem.admin,
            bersih: matchedItem.bersih,
            ket
          }).eq('id', targetRow.id);
        }
        updatedCount++;
        continue;
      }

      if (existingRows.length > 0) {
        skippedCount++;
        continue;
      }

      const unixSec = Number(ord.pay_time || ord.create_time || Math.floor(Date.now() / 1000));
      const wib = getWibParts(unixSec * 1000);

      splitItems.forEach(it => {
        toInsert.push({
          tx_timestamp: wib.timestamp,
          tx_date: wib.date,
          tx_month: wib.month,
          tx_year: wib.year,
          user_label: 'Shopee API',
          jenis: 'Penjualan Masuk',
          sku: it.sku,
          channel: 'Shopee',
          qty: it.qty,
          kotor: it.kotor,
          admin: it.admin,
          bersih: it.bersih,
          ket
        });
        if (it.sku && it.sku !== '-' && it.qty > 0) {
          stockDelta[it.sku] = (stockDelta[it.sku] || 0) + it.qty;
        }
      });
    }
  }

  if (toInsert.length > 0) {
    const { error } = await supabase.from('transactions').insert(toInsert);
    if (error) throw new Error(`Gagal simpan transaksi Shopee: ${error.message}`);
  }

  await supabase.from('marketplace_connections').update({
    last_sync_at: new Date().toISOString(),
    last_error: '',
    updated_at: new Date().toISOString()
  }).eq('platform', 'shopee');

  return {
    platform: 'shopee',
    connected: true,
    inserted: toInsert.length,
    updated: updatedCount,
    skipped: skippedCount,
    stockDelta
  };
}

async function syncTikTokOrders(supabase, opts = {}) {
  const conn = await ensureValidToken(supabase, 'tiktok');
  if (!conn) return { platform: 'tiktok', connected: false, inserted: 0, updated: 0, skipped: 0 };

  const settings = await getSettingsMap(supabase);
  const days = Number(opts.days || settings.MP_SYNC_DAYS || 7);
  const nowSec = Math.floor(Date.now() / 1000);
  const fromSec = nowSec - Math.min(30, Math.max(1, days)) * 86400;

  let orders = [];
  if (opts.orderId) {
    orders = await tiktok.getOrderDetail(conn.access_token, conn.shop_cipher, [String(opts.orderId)]);
  } else {
    let pageToken = '';
    do {
      const res = await tiktok.searchOrders(conn.access_token, conn.shop_cipher, fromSec, nowSec, pageToken);
      orders.push(...(res.orders || []));
      pageToken = res.next_page_token || '';
    } while (pageToken && orders.length < 200);
  }

  if (orders.length === 0) {
    await supabase.from('marketplace_connections').update({ last_sync_at: new Date().toISOString(), last_error: '' }).eq('platform', 'tiktok');
    return { platform: 'tiktok', connected: true, inserted: 0, updated: 0, skipped: 0, stockDelta: {} };
  }

  const [existingByOrder, prodRes, mapRes] = await Promise.all([
    indexExistingOrders(supabase),
    supabase.from('products').select('sku, nama, stok_gudang'),
    supabase.from('marketplace_sku_mappings').select('*').eq('platform', 'tiktok')
  ]);
  const resolveSku = buildSkuResolver(mapRes.data, prodRes.data);

  const toInsert = [];
  const stockDelta = {};
  let updatedCount = 0;
  let skippedCount = 0;

  for (const ord of orders) {
    const status = String(ord.status || '').toUpperCase();
    if (['UNPAID', 'CANCELLED'].includes(status)) {
      skippedCount++;
      continue;
    }

    const orderId = String(ord.id);
    const existingRows = existingByOrder[orderId] || [];
    const hasEstimatedOnly = existingRows.length > 0 && existingRows.some(r => String(r.ket || '').includes('[EST]'));

    if (existingRows.length > 0 && !hasEstimatedOnly) {
      skippedCount++;
      continue;
    }

    const groupedItems = {};
    (ord.line_items || []).forEach(it => {
      const resolved = resolveSku('tiktok', it.product_id, it.sku_id, it.seller_sku, it.product_name);
      const salePrice = Number(it.sale_price ?? it.original_price ?? 0);
      if (!groupedItems[resolved]) {
        groupedItems[resolved] = { sku: resolved, qty: 0, lineKotor: 0 };
      }
      groupedItems[resolved].qty += 1;
      groupedItems[resolved].lineKotor += salePrice;
    });
    const rawItems = Object.values(groupedItems);
    if (rawItems.length === 0) { skippedCount++; continue; }

    const payment = ord.payment || {};
    const subTotal = Number(payment.sub_total || 0);
    const sellerDisc = Number(payment.seller_discount || 0);
    const itemsSumKotor = rawItems.reduce((s, it) => s + it.lineKotor, 0);
    let kotor = subTotal > 0 ? Math.max(0, subTotal - sellerDisc) : itemsSumKotor;
    let admin = 0;
    let bersih = kotor;
    let isEstimated = true;

    const stmts = await tiktok.getOrderStatementTransactions(conn.access_token, conn.shop_cipher, orderId);
    if (stmts && stmts.length > 0) {
      let settlementSum = 0;
      let revenueSum = 0;
      let feeSum = 0;
      stmts.forEach(st => {
        settlementSum += Number(st.settlement_amount || 0);
        revenueSum += Number(st.revenue_amount || 0);
        feeSum += Math.abs(Number(st.fee_amount || 0));
      });
      if (settlementSum > 0) {
        if (revenueSum > 0) kotor = revenueSum;
        bersih = settlementSum;
        admin = feeSum > 0 ? feeSum : Math.max(0, kotor - bersih);
        isEstimated = false;
      }
    }

    const splitItems = splitProportions(rawItems, kotor, admin, bersih);
    const ket = isEstimated ? `TikTok Shop #${orderId} [EST]` : `TikTok Shop #${orderId}`;

    if (hasEstimatedOnly && !isEstimated) {
      for (let idx = 0; idx < existingRows.length; idx++) {
        const targetRow = existingRows[idx];
        const matchedItem = splitItems[idx] || splitItems[0];
        await supabase.from('transactions').update({
          kotor: matchedItem.kotor,
          admin: matchedItem.admin,
          bersih: matchedItem.bersih,
          ket
        }).eq('id', targetRow.id);
      }
      updatedCount++;
      continue;
    }

    if (existingRows.length > 0) {
      skippedCount++;
      continue;
    }

    const unixSec = Number(ord.paid_time || ord.create_time || Math.floor(Date.now() / 1000));
    const wib = getWibParts(unixSec * 1000);

    splitItems.forEach(it => {
      toInsert.push({
        tx_timestamp: wib.timestamp,
        tx_date: wib.date,
        tx_month: wib.month,
        tx_year: wib.year,
        user_label: 'TikTok Shop API',
        jenis: 'Penjualan Masuk',
        sku: it.sku,
        channel: 'TikTok Shop',
        qty: it.qty,
        kotor: it.kotor,
        admin: it.admin,
        bersih: it.bersih,
        ket
      });
      if (it.sku && it.sku !== '-' && it.qty > 0) {
        stockDelta[it.sku] = (stockDelta[it.sku] || 0) + it.qty;
      }
    });
  }

  if (toInsert.length > 0) {
    const { error } = await supabase.from('transactions').insert(toInsert);
    if (error) throw new Error(`Gagal simpan transaksi TikTok Shop: ${error.message}`);
  }

  await supabase.from('marketplace_connections').update({
    last_sync_at: new Date().toISOString(),
    last_error: '',
    updated_at: new Date().toISOString()
  }).eq('platform', 'tiktok');

  return {
    platform: 'tiktok',
    connected: true,
    inserted: toInsert.length,
    updated: updatedCount,
    skipped: skippedCount,
    stockDelta
  };
}

async function applyStockDeduction(supabase, combinedDelta) {
  const skus = Object.keys(combinedDelta || {}).filter(s => s && s !== '-');
  if (skus.length === 0) return [];

  const { data: prods } = await supabase.from('products').select('sku, stok_gudang').in('sku', skus);
  const updatedSkus = [];
  for (const p of (prods || [])) {
    const delta = combinedDelta[p.sku] || 0;
    if (delta > 0) {
      const nextStok = Math.max(0, (Number(p.stok_gudang) || 0) - delta);
      await supabase.from('products').update({
        stok_gudang: nextStok,
        updated_at: new Date().toISOString()
      }).eq('sku', p.sku);
      updatedSkus.push(p.sku);
    }
  }
  return updatedSkus;
}

async function pushStockToMarketplaces(supabase, targetSkus = null, targetPlatform = null) {
  const [prodRes, mapRes] = await Promise.all([
    supabase.from('products').select('sku, stok_gudang'),
    supabase.from('marketplace_sku_mappings').select('*').eq('sync_stock', true)
  ]);

  const stockBySku = {};
  (prodRes.data || []).forEach(p => { stockBySku[p.sku] = Math.max(0, Number(p.stok_gudang) || 0); });

  const mappings = (mapRes.data || []).filter(m => {
    if (!m.web_sku || stockBySku[m.web_sku] === undefined) return false;
    if (targetPlatform && m.platform !== targetPlatform) return false;
    if (Array.isArray(targetSkus) && targetSkus.length > 0 && !targetSkus.includes(m.web_sku)) return false;
    return true;
  });

  if (mappings.length === 0) return { pushed: 0, errors: [] };

  const shopeeConn = (!targetPlatform || targetPlatform === 'shopee') ? await ensureValidToken(supabase, 'shopee') : null;
  const tiktokConn = (!targetPlatform || targetPlatform === 'tiktok') ? await ensureValidToken(supabase, 'tiktok') : null;

  let pushed = 0;
  const errors = [];

  for (const m of mappings) {
    const qty = stockBySku[m.web_sku];
    try {
      if (m.platform === 'shopee' && shopeeConn) {
        await shopee.updateStock(shopeeConn.access_token, shopeeConn.shop_id, m.external_product_id, m.external_model_id || 0, qty);
        pushed++;
      } else if (m.platform === 'tiktok' && tiktokConn) {
        const invEntry = m.external_warehouse_id
          ? [{ warehouse_id: m.external_warehouse_id, quantity: qty }]
          : [{ quantity: qty }];
        await tiktok.updateInventory(tiktokConn.access_token, tiktokConn.shop_cipher, m.external_product_id, [{
          id: m.external_model_id,
          inventory: invEntry
        }]);
        pushed++;
      }
    } catch (err) {
      errors.push(`${m.platform}/${m.web_sku}: ${err.message}`);
    }
  }

  return { pushed, errors };
}

async function discoverSkuMappings(supabase, platform) {
  const conn = await ensureValidToken(supabase, platform);
  if (!conn) throw new Error(`${platform} belum terhubung.`);

  const { data: prods } = await supabase.from('products').select('sku, nama');
  const resolveSku = buildSkuResolver([], prods);
  const discovered = [];

  if (platform === 'shopee') {
    let offset = 0;
    let hasNext = true;
    while (hasNext && offset < 200) {
      const list = await shopee.getItemList(conn.access_token, conn.shop_id, offset, 50);
      const itemIds = (list.item || []).map(i => i.item_id);
      if (itemIds.length === 0) break;

      const baseInfos = await shopee.getItemBaseInfo(conn.access_token, conn.shop_id, itemIds);
      for (const item of baseInfos) {
        const modelsRes = await shopee.getModelList(conn.access_token, conn.shop_id, item.item_id).catch(() => ({ model: [] }));
        const models = modelsRes.model || [];
        if (models.length === 0) {
          const guessed = resolveSku('shopee', item.item_id, 0, item.item_sku, item.item_name);
          discovered.push({
            platform: 'shopee',
            external_product_id: String(item.item_id),
            external_model_id: '0',
            external_warehouse_id: '',
            external_sku: item.item_sku || '',
            external_name: item.item_name || '',
            web_sku: (prods || []).some(p => p.sku === guessed) ? guessed : '',
            sync_stock: true,
            updated_at: new Date().toISOString()
          });
        } else {
          models.forEach(mod => {
            const extSku = mod.model_sku || item.item_sku || '';
            const extName = `${item.item_name || ''} - ${mod.model_name || ''}`.trim();
            const guessed = resolveSku('shopee', item.item_id, mod.model_id, extSku, extName);
            discovered.push({
              platform: 'shopee',
              external_product_id: String(item.item_id),
              external_model_id: String(mod.model_id),
              external_warehouse_id: '',
              external_sku: extSku,
              external_name: extName,
              web_sku: (prods || []).some(p => p.sku === guessed) ? guessed : '',
              sync_stock: true,
              updated_at: new Date().toISOString()
            });
          });
        }
      }
      hasNext = Boolean(list.has_next_page);
      offset += 50;
    }
  } else if (platform === 'tiktok') {
    let pageToken = '';
    let count = 0;
    do {
      const res = await tiktok.searchProducts(conn.access_token, conn.shop_cipher, pageToken);
      for (const prod of (res.products || [])) {
        for (const sku of (prod.skus || [])) {
          const whId = (sku.inventory && sku.inventory[0] && sku.inventory[0].warehouse_id) ? String(sku.inventory[0].warehouse_id) : '';
          const extSku = sku.seller_sku || '';
          const guessed = resolveSku('tiktok', prod.id, sku.id, extSku, prod.title);
          discovered.push({
            platform: 'tiktok',
            external_product_id: String(prod.id),
            external_model_id: String(sku.id),
            external_warehouse_id: whId,
            external_sku: extSku,
            external_name: prod.title || '',
            web_sku: (prods || []).some(p => p.sku === guessed) ? guessed : '',
            sync_stock: true,
            updated_at: new Date().toISOString()
          });
        }
      }
      pageToken = res.next_page_token || '';
      count++;
    } while (pageToken && count < 4);
  }

  if (discovered.length > 0) {
    await supabase.from('marketplace_sku_mappings').upsert(discovered, {
      onConflict: 'platform,external_product_id,external_model_id'
    });
  }
  return { count: discovered.length, items: discovered };
}

async function notifyTelegramIfEnabled(supabase, settings, summaryText) {
  const token = String(settings.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(settings.TELEGRAM_CHAT_ID || '').trim();
  const auto = String(settings.TELEGRAM_AUTO_NOTIFY || 'false') === 'true';
  if (!token || !chatId || !auto) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: summaryText, parse_mode: 'HTML' })
    });
  } catch (e) {
    console.error('Telegram notify error:', e);
  }
}

async function runFullSync(supabase, opts = {}) {
  const settings = await getSettingsMap(supabase);
  const autoDeduct = String(settings.MP_AUTO_DEDUCT_STOCK || 'true') === 'true';
  const autoPush = String(settings.MP_AUTO_STOCK_PUSH || 'true') === 'true';

  const results = [];
  const errors = [];
  const combinedDelta = {};

  if (!opts.platform || opts.platform === 'shopee') {
    try {
      const r = await syncShopeeOrders(supabase, opts);
      results.push(r);
      Object.entries(r.stockDelta || {}).forEach(([k, v]) => { combinedDelta[k] = (combinedDelta[k] || 0) + v; });
    } catch (err) {
      errors.push(`Shopee: ${err.message}`);
    }
  }

  if (!opts.platform || opts.platform === 'tiktok') {
    try {
      const r = await syncTikTokOrders(supabase, opts);
      results.push(r);
      Object.entries(r.stockDelta || {}).forEach(([k, v]) => { combinedDelta[k] = (combinedDelta[k] || 0) + v; });
    } catch (err) {
      errors.push(`TikTok Shop: ${err.message}`);
    }
  }

  let affectedSkus = [];
  if (autoDeduct && Object.keys(combinedDelta).length > 0) {
    affectedSkus = await applyStockDeduction(supabase, combinedDelta);
  }

  let pushRes = { pushed: 0, errors: [] };
  if (autoPush && affectedSkus.length > 0) {
    pushRes = await pushStockToMarketplaces(supabase, affectedSkus);
  }

  const totalInserted = results.reduce((s, r) => s + (r.inserted || 0), 0);
  const totalUpdated = results.reduce((s, r) => s + (r.updated || 0), 0);

  if (totalInserted > 0) {
    const wib = getWibParts();
    await supabase.from('audit_logs').insert({
      timestamp: wib.timestamp,
      username: opts.actor || 'System Sync',
      role: 'Automation',
      activity: 'SYNC_MARKETPLACE_API',
      detail: `Sync ${totalInserted} order baru, ${totalUpdated} update settlement, push stok: ${pushRes.pushed}`
    });

    const lines = results.filter(r => r.inserted > 0).map(r => `• <b>${r.platform === 'shopee' ? 'Shopee' : 'TikTok Shop'}</b>: ${r.inserted} order baru`).join('\n');
    await notifyTelegramIfEnabled(
      supabase,
      settings,
      `<b>🔄 SINKRONISASI MARKETPLACE OTOMATIS</b>\n${lines}\n📦 Stok Gudang & Marketplace diperbarui otomatis.`
    );
  }

  return {
    success: errors.length === 0,
    results,
    affectedSkus,
    stockPushed: pushRes.pushed,
    errors: [...errors, ...pushRes.errors]
  };
}

module.exports = {
  ensureValidToken,
  syncShopeeOrders,
  syncTikTokOrders,
  pushStockToMarketplaces,
  discoverSkuMappings,
  runFullSync
};
