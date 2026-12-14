const { createClient } = require('@supabase/supabase-js');

function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '';
  if (!url || !key) return null;
  return createClient(url, key);
}

async function getSettingsMap(supabase) {
  const { data } = await supabase.from('settings').select('key, value');
  const map = {
    MIN_STOCK_ALERT: '10',
    MP_AUTO_DEDUCT_STOCK: 'true',
    MP_AUTO_STOCK_PUSH: 'true',
    MP_SYNC_DAYS: '7'
  };
  (data || []).forEach(r => { map[r.key] = r.value; });
  return map;
}

function getWibParts(dateInput) {
  const d = dateInput ? new Date(dateInput) : new Date();
  const valid = isNaN(d.getTime()) ? new Date() : d;
  const wib = new Date(valid.getTime() + 7 * 60 * 60 * 1000);
  const iso = wib.toISOString();
  const date = iso.slice(0, 10);
  return {
    timestamp: `${date} ${iso.slice(11, 19)}`,
    date,
    month: date.slice(0, 7),
    year: date.slice(0, 4)
  };
}

module.exports = {
  getSupabaseAdmin,
  getSettingsMap,
  getWibParts
};
