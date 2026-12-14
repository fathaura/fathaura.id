const { getSupabaseAdmin } = require('../../lib/supabase-admin');
const { getShopeeConfig } = require('../../lib/marketplace-shopee');
const { getTikTokConfig } = require('../../lib/marketplace-tiktok');
const {
  runFullSync,
  pushStockToMarketplaces,
  discoverSkuMappings
} = require('../../lib/marketplace-sync');

module.exports = async function handler(req, res) {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return res.status(500).json({ success: false, message: 'SUPABASE_URL / KEY belum dikonfigurasi.' });
  }

  try {
    // 1. GET: Cron or Status
    if (req.method === 'GET') {
      if (req.query && req.query.cron === 'sync') {
        const result = await runFullSync(supabase, { actor: 'Vercel Cron' });
        await supabase.from('settings').upsert({
          key: 'MP_LAST_CRON_LOG',
          value: JSON.stringify({ at: new Date().toISOString(), ...result })
        }, { onConflict: 'key' });
        return res.status(200).json(result);
      }

      const [connRes, mapRes] = await Promise.all([
        supabase.from('marketplace_connections').select('platform, shop_id, shop_name, region, status, last_error, last_sync_at, updated_at'),
        supabase.from('marketplace_sku_mappings').select('*').order('platform').order('external_name')
      ]);

      return res.status(200).json({
        success: true,
        env: {
          shopeeConfigured: getShopeeConfig().isConfigured,
          tiktokConfigured: getTikTokConfig().isConfigured
        },
        connections: connRes.data || [],
        mappings: mapRes.data || []
      });
    }

    // 2. POST: Manual actions from Web UI
    if (req.method === 'POST') {
      const body = req.body || {};
      const action = body.action;

      if (action === 'sync_orders') {
        const result = await runFullSync(supabase, {
          platform: body.platform || undefined,
          days: body.days ? Number(body.days) : undefined,
          actor: body.actor || 'Web Admin'
        });
        return res.status(200).json(result);
      }

      if (action === 'push_stock') {
        const result = await pushStockToMarketplaces(supabase, body.skus || null, body.platform || null);
        return res.status(200).json({
          success: result.errors.length === 0,
          ...result
        });
      }

      if (action === 'discover_skus') {
        if (!body.platform) return res.status(400).json({ success: false, message: 'Platform wajib diisi.' });
        const result = await discoverSkuMappings(supabase, body.platform);
        return res.status(200).json({ success: true, ...result });
      }

      if (action === 'save_mapping') {
        const { id, web_sku, sync_stock } = body;
        if (!id) return res.status(400).json({ success: false, message: 'Mapping ID wajib diisi.' });
        const { error } = await supabase
          .from('marketplace_sku_mappings')
          .update({
            web_sku: String(web_sku || '').trim(),
            sync_stock: Boolean(sync_stock),
            updated_at: new Date().toISOString()
          })
          .eq('id', id);
        if (error) return res.status(200).json({ success: false, message: error.message });
        return res.status(200).json({ success: true, message: 'Mapping SKU disimpan.' });
      }

      return res.status(400).json({ success: false, message: 'Action tidak dikenal.' });
    }

    return res.status(405).json({ success: false, message: 'Method not allowed' });
  } catch (err) {
    console.error('Marketplace Sync API error:', err);
    return res.status(200).json({ success: false, message: err.message });
  }
};
