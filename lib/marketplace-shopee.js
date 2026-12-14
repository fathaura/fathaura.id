const crypto = require('crypto');

function getShopeeConfig() {
  const partnerId = Number(process.env.SHOPEE_PARTNER_ID || 0);
  const partnerKey = String(process.env.SHOPEE_PARTNER_KEY || '').trim();
  const isSandbox = String(process.env.SHOPEE_ENV || 'live').toLowerCase() === 'sandbox';
  const host = isSandbox
    ? 'https://partner.test-stable.shopeemobile.com'
    : 'https://partner.shopeemobile.com';
  return { partnerId, partnerKey, host, isConfigured: Boolean(partnerId && partnerKey) };
}

function signShopee(partnerKey, baseStr) {
  return crypto.createHmac('sha256', partnerKey).update(baseStr).digest('hex');
}

function getAuthUrl(redirectUrl) {
  const { partnerId, partnerKey, host, isConfigured } = getShopeeConfig();
  if (!isConfigured) throw new Error('SHOPEE_PARTNER_ID / SHOPEE_PARTNER_KEY belum diset di Vercel Env.');
  const path = '/api/v2/shop/auth_partner';
  const timestamp = Math.floor(Date.now() / 1000);
  const sign = signShopee(partnerKey, `${partnerId}${path}${timestamp}`);
  const params = new URLSearchParams({
    partner_id: String(partnerId),
    timestamp: String(timestamp),
    sign,
    redirect: redirectUrl
  });
  return `${host}${path}?${params.toString()}`;
}

async function shopeePublicPost(path, bodyObj) {
  const { partnerId, partnerKey, host, isConfigured } = getShopeeConfig();
  if (!isConfigured) throw new Error('SHOPEE_PARTNER_ID / SHOPEE_PARTNER_KEY belum diset.');
  const timestamp = Math.floor(Date.now() / 1000);
  const sign = signShopee(partnerKey, `${partnerId}${path}${timestamp}`);
  const url = `${host}${path}?partner_id=${partnerId}&timestamp=${timestamp}&sign=${sign}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bodyObj)
  });
  const json = await res.json();
  if (json.error) throw new Error(`Shopee API Error (${json.error}): ${json.message || ''}`);
  return json;
}

async function exchangeToken(code, shopId) {
  const { partnerId } = getShopeeConfig();
  return shopeePublicPost('/api/v2/auth/token/get', {
    code: String(code),
    shop_id: Number(shopId),
    partner_id: partnerId
  });
}

async function refreshAccessToken(refreshToken, shopId) {
  const { partnerId } = getShopeeConfig();
  return shopeePublicPost('/api/v2/auth/access_token/get', {
    refresh_token: String(refreshToken),
    shop_id: Number(shopId),
    partner_id: partnerId
  });
}

async function shopeeShopRequest(method, path, accessToken, shopId, queryObj = {}, bodyObj = null) {
  const { partnerId, partnerKey, host, isConfigured } = getShopeeConfig();
  if (!isConfigured) throw new Error('SHOPEE_PARTNER_ID / SHOPEE_PARTNER_KEY belum diset.');
  const timestamp = Math.floor(Date.now() / 1000);
  const sign = signShopee(partnerKey, `${partnerId}${path}${timestamp}${accessToken}${shopId}`);

  const params = new URLSearchParams({
    partner_id: String(partnerId),
    timestamp: String(timestamp),
    access_token: String(accessToken),
    shop_id: String(shopId),
    sign
  });
  Object.entries(queryObj || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  });

  const opts = {
    method: method.toUpperCase(),
    headers: { 'Content-Type': 'application/json' }
  };
  if (bodyObj && method.toUpperCase() !== 'GET') {
    opts.body = JSON.stringify(bodyObj);
  }

  const res = await fetch(`${host}${path}?${params.toString()}`, opts);
  const json = await res.json();
  if (json.error) throw new Error(`Shopee ${path} Error (${json.error}): ${json.message || ''}`);
  return json;
}

async function getShopInfo(accessToken, shopId) {
  return shopeeShopRequest('GET', '/api/v2/shop/get_shop_info', accessToken, shopId);
}

async function getOrderList(accessToken, shopId, timeFrom, timeTo, cursor = '') {
  const res = await shopeeShopRequest('GET', '/api/v2/order/get_order_list', accessToken, shopId, {
    time_range_field: 'create_time',
    time_from: timeFrom,
    time_to: timeTo,
    page_size: 50,
    cursor
  });
  return res.response || { order_list: [], more: false, next_cursor: '' };
}

async function getOrderDetail(accessToken, shopId, orderSnList) {
  if (!orderSnList || orderSnList.length === 0) return [];
  const res = await shopeeShopRequest('GET', '/api/v2/order/get_order_detail', accessToken, shopId, {
    order_sn_list: orderSnList.join(','),
    response_optional_fields: 'item_list,total_amount,pay_time,create_time,order_status,buyer_user_id'
  });
  return (res.response && res.response.order_list) || [];
}

async function getEscrowDetail(accessToken, shopId, orderSn) {
  try {
    const res = await shopeeShopRequest('GET', '/api/v2/payment/get_escrow_detail', accessToken, shopId, {
      order_sn: orderSn
    });
    return res.response || null;
  } catch (e) {
    return null;
  }
}

async function getItemList(accessToken, shopId, offset = 0, pageSize = 50) {
  const res = await shopeeShopRequest('GET', '/api/v2/product/get_item_list', accessToken, shopId, {
    offset,
    page_size: pageSize,
    item_status: 'NORMAL'
  });
  return res.response || { item: [], has_next_page: false };
}

async function getItemBaseInfo(accessToken, shopId, itemIdList) {
  if (!itemIdList || itemIdList.length === 0) return [];
  const res = await shopeeShopRequest('GET', '/api/v2/product/get_item_base_info', accessToken, shopId, {
    item_id_list: itemIdList.join(',')
  });
  return (res.response && res.response.item_list) || [];
}

async function getModelList(accessToken, shopId, itemId) {
  const res = await shopeeShopRequest('GET', '/api/v2/product/get_model_list', accessToken, shopId, {
    item_id: itemId
  });
  return res.response || { model: [] };
}

async function updateStock(accessToken, shopId, itemId, modelId, stockQty) {
  const stockEntry = {
    model_id: Number(modelId) || 0,
    seller_stock: [{ stock: Math.max(0, Number(stockQty) || 0) }]
  };
  return shopeeShopRequest('POST', '/api/v2/product/update_stock', accessToken, shopId, {}, {
    item_id: Number(itemId),
    stock_list: [stockEntry]
  });
}

function verifyWebhookSignature(rawBody, authorizationHeader, fullUrl) {
  const { partnerKey } = getShopeeConfig();
  if (!partnerKey || !authorizationHeader) return false;
  const baseStr = `${fullUrl}|${rawBody}`;
  const expected = signShopee(partnerKey, baseStr);
  return expected === String(authorizationHeader).trim();
}

module.exports = {
  getShopeeConfig,
  getAuthUrl,
  exchangeToken,
  refreshAccessToken,
  getShopInfo,
  getOrderList,
  getOrderDetail,
  getEscrowDetail,
  getItemList,
  getItemBaseInfo,
  getModelList,
  updateStock,
  verifyWebhookSignature
};
