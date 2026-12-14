const crypto = require('crypto');

function getTikTokConfig() {
  const appKey = String(process.env.TIKTOK_APP_KEY || '').trim();
  const appSecret = String(process.env.TIKTOK_APP_SECRET || '').trim();
  const serviceId = String(process.env.TIKTOK_SERVICE_ID || '').trim();
  const isSandbox = String(process.env.TIKTOK_ENV || 'live').toLowerCase() === 'sandbox';
  const apiHost = isSandbox
    ? 'https://open-api-sandbox.tiktokglobalshop.com'
    : 'https://open-api.tiktokglobalshop.com';
  const authHost = 'https://auth.tiktok-shops.com';
  return { appKey, appSecret, serviceId, apiHost, authHost, isConfigured: Boolean(appKey && appSecret) };
}

function signTikTok(appSecret, path, queryParams, rawBody = '') {
  const keys = Object.keys(queryParams)
    .filter(k => k !== 'sign' && k !== 'access_token')
    .sort();
  let paramStr = '';
  keys.forEach(k => {
    paramStr += `${k}${queryParams[k]}`;
  });
  const baseStr = `${appSecret}${path}${paramStr}${rawBody || ''}${appSecret}`;
  return crypto.createHmac('sha256', appSecret).update(baseStr).digest('hex');
}

function getAuthUrl(state = 'fathaura') {
  const { appKey, serviceId, authHost, isConfigured } = getTikTokConfig();
  if (!isConfigured) throw new Error('TIKTOK_APP_KEY / TIKTOK_APP_SECRET belum diset di Vercel Env.');
  if (serviceId) {
    return `https://services.tiktokshop.com/open/authorize?service_id=${encodeURIComponent(serviceId)}&state=${encodeURIComponent(state)}`;
  }
  return `${authHost}/oauth/authorize?app_key=${encodeURIComponent(appKey)}&state=${encodeURIComponent(state)}`;
}

async function exchangeToken(authCode) {
  const { appKey, appSecret, authHost, isConfigured } = getTikTokConfig();
  if (!isConfigured) throw new Error('TIKTOK_APP_KEY / TIKTOK_APP_SECRET belum diset.');
  const params = new URLSearchParams({
    app_key: appKey,
    app_secret: appSecret,
    auth_code: String(authCode),
    grant_type: 'authorized_code'
  });
  const res = await fetch(`${authHost}/api/v2/token/get?${params.toString()}`);
  const json = await res.json();
  if (json.code !== 0) throw new Error(`TikTok Token Error (${json.code}): ${json.message || ''}`);
  return json.data;
}

async function refreshAccessToken(refreshToken) {
  const { appKey, appSecret, authHost, isConfigured } = getTikTokConfig();
  if (!isConfigured) throw new Error('TIKTOK_APP_KEY / TIKTOK_APP_SECRET belum diset.');
  const params = new URLSearchParams({
    app_key: appKey,
    app_secret: appSecret,
    refresh_token: String(refreshToken),
    grant_type: 'refresh_token'
  });
  const res = await fetch(`${authHost}/api/v2/token/refresh?${params.toString()}`);
  const json = await res.json();
  if (json.code !== 0) throw new Error(`TikTok Refresh Error (${json.code}): ${json.message || ''}`);
  return json.data;
}

async function tiktokRequest(method, path, accessToken, queryObj = {}, bodyObj = null) {
  const { appKey, appSecret, apiHost, isConfigured } = getTikTokConfig();
  if (!isConfigured) throw new Error('TIKTOK_APP_KEY / TIKTOK_APP_SECRET belum diset.');
  const timestamp = Math.floor(Date.now() / 1000);
  const queryParams = {
    app_key: appKey,
    timestamp: String(timestamp)
  };
  Object.entries(queryObj || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') queryParams[k] = String(v);
  });

  const rawBody = (bodyObj && method.toUpperCase() !== 'GET') ? JSON.stringify(bodyObj) : '';
  const sign = signTikTok(appSecret, path, queryParams, rawBody);
  queryParams.sign = sign;

  const qs = new URLSearchParams(queryParams).toString();
  const opts = {
    method: method.toUpperCase(),
    headers: {
      'Content-Type': 'application/json',
      'x-tts-access-token': String(accessToken)
    }
  };
  if (rawBody) opts.body = rawBody;

  const res = await fetch(`${apiHost}${path}?${qs}`, opts);
  const json = await res.json();
  if (json.code !== 0) throw new Error(`TikTok ${path} Error (${json.code}): ${json.message || ''}`);
  return json.data || {};
}

async function getAuthorizedShops(accessToken) {
  const data = await tiktokRequest('GET', '/authorization/202309/shops', accessToken);
  return data.shops || [];
}

async function searchOrders(accessToken, shopCipher, createTimeGe, createTimeLt, pageToken = '') {
  const query = { shop_cipher: shopCipher, page_size: 50 };
  if (pageToken) query.page_token = pageToken;
  return tiktokRequest('POST', '/order/202309/orders/search', accessToken, query, {
    create_time_ge: createTimeGe,
    create_time_lt: createTimeLt
  });
}

async function getOrderDetail(accessToken, shopCipher, orderIds) {
  if (!orderIds || orderIds.length === 0) return [];
  const data = await tiktokRequest('GET', '/order/202309/orders', accessToken, {
    shop_cipher: shopCipher,
    ids: orderIds.join(',')
  });
  return data.orders || [];
}

async function getOrderStatementTransactions(accessToken, shopCipher, orderId) {
  try {
    const data = await tiktokRequest(
      'GET',
      `/finance/202309/orders/${encodeURIComponent(orderId)}/statement_transactions`,
      accessToken,
      { shop_cipher: shopCipher }
    );
    return data.statement_transactions || [];
  } catch (e) {
    return [];
  }
}

async function searchProducts(accessToken, shopCipher, pageToken = '') {
  const query = { shop_cipher: shopCipher, page_size: 50 };
  if (pageToken) query.page_token = pageToken;
  return tiktokRequest('POST', '/product/202309/products/search', accessToken, query, {
    status: 'ACTIVATE'
  });
}

async function updateInventory(accessToken, shopCipher, productId, skusPayload) {
  return tiktokRequest(
    'POST',
    `/product/202309/products/${encodeURIComponent(productId)}/inventory/update`,
    accessToken,
    { shop_cipher: shopCipher },
    { skus: skusPayload }
  );
}

function verifyWebhookSignature(rawBody, signatureHeader) {
  const { appKey, appSecret } = getTikTokConfig();
  if (!appKey || !appSecret || !signatureHeader) return false;
  const expected = crypto.createHmac('sha256', appSecret).update(`${appKey}${rawBody}`).digest('hex');
  return expected === String(signatureHeader).trim();
}

module.exports = {
  getTikTokConfig,
  getAuthUrl,
  exchangeToken,
  refreshAccessToken,
  getAuthorizedShops,
  searchOrders,
  getOrderDetail,
  getOrderStatementTransactions,
  searchProducts,
  updateInventory,
  verifyWebhookSignature
};
