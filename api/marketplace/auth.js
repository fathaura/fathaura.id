const { getSupabaseAdmin } = require('../../lib/supabase-admin');
const shopee = require('../../lib/marketplace-shopee');
const tiktok = require('../../lib/marketplace-tiktok');

function getBaseUrl(req) {
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return `${proto}://${host}`;
}

module.exports = async function handler(req, res) {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return res.status(500).json({ success: false, message: 'SUPABASE_URL / KEY belum dikonfigurasi.' });
  }

  if (req.method === 'POST') {
    const body = req.body || {};
    if (body.action === 'disconnect' && body.platform) {
      const { error } = await supabase
        .from('marketplace_connections')
        .upsert({
          platform: body.platform,
          status: 'disconnected',
          access_token: '',
          refresh_token: '',
          shop_id: '',
          shop_name: '',
          shop_cipher: '',
          last_error: '',
          updated_at: new Date().toISOString()
        }, { onConflict: 'platform' });
      if (error) return res.status(200).json({ success: false, message: error.message });
      return res.status(200).json({ success: true, message: `${body.platform} berhasil diputuskan.` });
    }
    return res.status(400).json({ success: false, message: 'Aksi tidak dikenal.' });
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, message: 'Method not allowed' });
  }

  const { platform, action, code, auth_code, shop_id } = req.query || {};
  const baseUrl = getBaseUrl(req);

  try {
    // 1. Generate OAuth URL for frontend button
    if (action === 'url') {
      if (platform === 'shopee') {
        const redirectUrl = `${baseUrl}/api/marketplace/auth?platform=shopee`;
        return res.status(200).json({ success: true, url: shopee.getAuthUrl(redirectUrl) });
      }
      if (platform === 'tiktok') {
        return res.status(200).json({ success: true, url: tiktok.getAuthUrl('fathaura_tiktok') });
      }
      return res.status(400).json({ success: false, message: 'Platform tidak valid.' });
    }

    // 2. OAuth Callback from Shopee
    if (platform === 'shopee' && code && shop_id) {
      const tok = await shopee.exchangeToken(code, shop_id);
      let shopName = `Shopee #${shop_id}`;
      let region = 'ID';
      try {
        const info = await shopee.getShopInfo(tok.access_token, shop_id);
        if (info.shop_name) shopName = info.shop_name;
        if (info.region) region = info.region;
      } catch (_) {}

      const expAt = new Date(Date.now() + (Number(tok.expire_in || 14400) * 1000)).toISOString();
      await supabase.from('marketplace_connections').upsert({
        platform: 'shopee',
        shop_id: String(shop_id),
        shop_name: shopName,
        region,
        access_token: tok.access_token,
        refresh_token: tok.refresh_token || '',
        token_expires_at: expAt,
        status: 'connected',
        last_error: '',
        updated_at: new Date().toISOString()
      }, { onConflict: 'platform' });

      return res.redirect(302, `${baseUrl}/?mp_connected=shopee`);
    }

    // 3. OAuth Callback from TikTok Shop
    const ttCode = code || auth_code;
    if ((platform === 'tiktok' || (!platform && ttCode && !shop_id)) && ttCode) {
      const tok = await tiktok.exchangeToken(ttCode);
      const shops = await tiktok.getAuthorizedShops(tok.access_token);
      const mainShop = shops[0] || {};
      const expAt = tok.access_token_expire_in
        ? new Date(Number(tok.access_token_expire_in) * 1000).toISOString()
        : new Date(Date.now() + 6 * 3600 * 1000).toISOString();

      await supabase.from('marketplace_connections').upsert({
        platform: 'tiktok',
        shop_id: String(mainShop.id || ''),
        shop_name: mainShop.name || tok.seller_name || 'TikTok Shop',
        shop_cipher: mainShop.cipher || '',
        region: mainShop.region || 'ID',
        access_token: tok.access_token,
        refresh_token: tok.refresh_token || '',
        token_expires_at: expAt,
        status: 'connected',
        last_error: '',
        updated_at: new Date().toISOString()
      }, { onConflict: 'platform' });

      return res.redirect(302, `${baseUrl}/?mp_connected=tiktok`);
    }

    return res.status(400).json({ success: false, message: 'Parameter OAuth tidak lengkap.' });
  } catch (err) {
    console.error('Marketplace OAuth error:', err);
    return res.redirect(302, `${baseUrl}/?mp_error=${encodeURIComponent(err.message)}`);
  }
};
