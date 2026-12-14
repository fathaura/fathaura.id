const { getSupabaseAdmin } = require('../../lib/supabase-admin');
const { runFullSync } = require('../../lib/marketplace-sync');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).json({ ok: true, service: 'Fath Aura Marketplace Webhook' });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) return res.status(200).json({ ok: false });

  const body = req.body || {};

  try {
    // 1. Shopee Push Notification (code 3 = order status update)
    if (body.shop_id && body.data && body.data.ordersn) {
      const orderSn = String(body.data.ordersn);
      await runFullSync(supabase, {
        platform: 'shopee',
        orderSn,
        actor: 'Shopee Webhook'
      });
      return res.status(200).json({ ok: true, platform: 'shopee', orderSn });
    }

    // 2. TikTok Shop Webhook (type 1 = Order Status Change)
    if (body.type === 1 && body.data && body.data.order_id) {
      const orderId = String(body.data.order_id);
      await runFullSync(supabase, {
        platform: 'tiktok',
        orderId,
        actor: 'TikTok Webhook'
      });
      return res.status(200).json({ ok: true, platform: 'tiktok', orderId });
    }

    return res.status(200).json({ ok: true, ignored: true });
  } catch (err) {
    console.error('Marketplace Webhook error:', err);
    // Return 200 so marketplace doesn't disable webhook on transient errors
    return res.status(200).json({ ok: false, error: err.message });
  }
};
