const { createClient } = require('@supabase/supabase-js');

function getSupabaseClient(body) {
  const url = process.env.SUPABASE_URL || (body && body.sbUrl) || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || (body && body.sbKey) || '';
  if (!url || !key) return null;
  return createClient(url, key);
}

function escapeTgHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getWibNow() {
  const now = new Date();
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const iso = wib.toISOString();
  return {
    day: iso.slice(0, 10),
    month: iso.slice(0, 7),
    year: iso.slice(0, 4)
  };
}

function getBotInlineKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: '📊 Laporan All', callback_data: 'cb_laporan' },
        { text: '📅 Lap. Harian', callback_data: 'cb_lap_harian' }
      ],
      [
        { text: '📆 Lap. Bulanan', callback_data: 'cb_lap_bulanan' },
        { text: '📈 Lap. Tahunan', callback_data: 'cb_lap_tahunan' }
      ],
      [
        { text: '📦 Cek Stok', callback_data: 'cb_stok' },
        { text: '🤝 Stok Agen', callback_data: 'cb_agen' }
      ],
      [
        { text: '🔥 Rekap Terjual', callback_data: 'cb_terjual' }
      ]
    ]
  };
}

async function getSettingsMap(supabase) {
  const { data } = await supabase.from('settings').select('key, value');
  const map = { MIN_STOCK_ALERT: '10' };
  (data || []).forEach(r => { map[r.key] = r.value; });
  return map;
}

async function getAggregatedData(supabase) {
  const [settings, prodRes, agStockRes, txRes] = await Promise.all([
    getSettingsMap(supabase),
    supabase.from('products').select('*'),
    supabase.from('agent_stock').select('*'),
    supabase.from('transactions').select('*')
  ]);

  const wib = getWibNow();
  let totalModalAll = 0, kasBersih = 0, totalPengeluaranAll = 0;
  let omzetAll = 0, omzetTahun = 0, omzetBulan = 0, omzetHari = 0;
  const stokMap = {}, skuNameMap = {}, salesBySku = {};
  let totalStok = 0, totalStokAgen = 0;

  (prodRes.data || []).forEach(p => {
    stokMap[p.sku] = Number(p.stok_gudang) || 0;
    skuNameMap[p.sku] = p.nama || p.sku;
    salesBySku[p.sku] = 0;
    totalStok += stokMap[p.sku];
  });

  const agentStockList = (agStockRes.data || []).map(a => {
    const sisa = Number(a.sisa) || 0;
    totalStokAgen += sisa;
    return {
      agen: a.agen,
      sku: a.sku,
      varian: a.varian || skuNameMap[a.sku] || a.sku,
      dibawa: Number(a.dibawa) || 0,
      terjual: Number(a.terjual) || 0,
      sisa
    };
  });

  const transactions = txRes.data || [];
  transactions.forEach(t => {
    const jenis = String(t.jenis || '');
    const kotor = Number(t.kotor) || 0;
    const bersih = Number(t.bersih) || 0;
    const qty = Number(t.qty) || 0;

    if (jenis.includes('Pemasukan Modal')) {
      totalModalAll += kotor;
      kasBersih += kotor;
    } else if (jenis === 'Penjualan Masuk' || jenis === 'Penjualan Agen') {
      kasBersih += bersih;
      omzetAll += kotor;
      if (t.tx_year === wib.year) omzetTahun += kotor;
      if (t.tx_month === wib.month) omzetBulan += kotor;
      if (t.tx_date === wib.day) omzetHari += kotor;
      if (t.sku && t.sku !== '-') {
        salesBySku[t.sku] = (salesBySku[t.sku] || 0) + qty;
      }
    } else if (jenis === 'Biaya Ads / Iklan' || jenis === 'Pengeluaran Operasional') {
      kasBersih -= kotor;
      totalPengeluaranAll += kotor;
    }
  });

  let topSku = '', maxQty = -1;
  Object.keys(salesBySku).forEach(k => {
    if (salesBySku[k] > maxQty) { maxQty = salesBySku[k]; topSku = k; }
  });
  const bestSellerName = (topSku && maxQty > 0) ? (skuNameMap[topSku] || topSku) : '-';

  return {
    settings, wib, totalModalAll, kasBersih, totalPengeluaranAll,
    omzetAll, omzetTahun, omzetBulan, omzetHari,
    stokMap, skuNameMap, salesBySku, totalStok, totalStokAgen,
    agentStockList, bestSellerName, transactions
  };
}

function buildPeriodReportText(d, periodType) {
  const filterVal = periodType === 'harian' ? d.wib.day : (periodType === 'bulanan' ? d.wib.month : d.wib.year);
  let omzet = 0, bersih = 0, keluar = 0, modal = 0, pcsTotal = 0;
  const soldBySku = {};
  Object.keys(d.stokMap).forEach(k => { soldBySku[k] = 0; });

  d.transactions.forEach(t => {
    let match = true;
    if (periodType === 'harian') match = (t.tx_date === filterVal);
    else if (periodType === 'bulanan') match = (t.tx_month === filterVal);
    else if (periodType === 'tahunan') match = (t.tx_year === filterVal);
    if (!match) return;

    const jenis = String(t.jenis || '');
    const kotor = Number(t.kotor) || 0;
    const nBersih = Number(t.bersih) || 0;
    const qty = Number(t.qty) || 0;

    if (jenis === 'Penjualan Masuk' || jenis === 'Penjualan Agen') {
      omzet += kotor; bersih += nBersih; pcsTotal += qty;
      if (t.sku && t.sku !== '-') soldBySku[t.sku] = (soldBySku[t.sku] || 0) + qty;
    } else if (jenis === 'Biaya Ads / Iklan' || jenis === 'Pengeluaran Operasional') {
      keluar += kotor;
    } else if (jenis.includes('Pemasukan Modal')) {
      modal += kotor;
    }
  });

  const titleMap = {
    harian: `LAPORAN HARIAN (${filterVal})`,
    bulanan: `LAPORAN BULANAN (${filterVal})`,
    tahunan: `LAPORAN TAHUNAN (${filterVal})`
  };

  let msg = `<b>📊 ${titleMap[periodType] || 'LAPORAN FATH AURA'}</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `🏦 <b>Saldo Kas Bersih Saat Ini:</b> Rp ${Number(d.kasBersih).toLocaleString('id-ID')}\n` +
    `💰 <b>Omzet Periode:</b> Rp ${Number(omzet).toLocaleString('id-ID')}\n` +
    `✅ <b>Penjualan Bersih:</b> Rp ${Number(bersih).toLocaleString('id-ID')}\n` +
    `💸 <b>Pengeluaran:</b> Rp ${Number(keluar).toLocaleString('id-ID')}\n` +
    (modal > 0 ? `📥 <b>Modal Masuk:</b> Rp ${Number(modal).toLocaleString('id-ID')}\n` : '') +
    `📈 <b>Arus Kas Periode:</b> Rp ${Number(bersih - keluar).toLocaleString('id-ID')}\n\n` +
    `<b>📦 STOK & PENJUALAN (${pcsTotal} pcs terjual):</b>\n`;

  Object.keys(d.stokMap).forEach(sku => {
    const nama = escapeTgHtml(d.skuNameMap[sku] || sku);
    msg += `• <b>${nama}</b>: Laku <b>${soldBySku[sku] || 0}</b> pcs | Sisa Gudang: <b>${d.stokMap[sku]}</b> pcs\n`;
  });
  return msg;
}

async function buildReply(supabase, cmd) {
  const d = await getAggregatedData(supabase);
  if (cmd === '/start' || cmd === '/help' || cmd === '/menu') {
    return '<b>🌟 FATH AURA BOT MONITOR</b>\n\nSilakan langsung klik tombol menu di bawah ini:';
  }
  if (cmd === '/harian') return buildPeriodReportText(d, 'harian');
  if (cmd === '/bulanan') return buildPeriodReportText(d, 'bulanan');
  if (cmd === '/tahunan') return buildPeriodReportText(d, 'tahunan');
  if (cmd === '/laporan' || cmd === '/ringkasan') {
    const totalMasukAll = Number(d.totalModalAll || 0) + Number(d.omzetAll || 0);
    return `<b>📊 LAPORAN FATH AURA</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `🏦 <b>Kas Bersih:</b> Rp ${Number(d.kasBersih).toLocaleString('id-ID')}\n` +
      `📥 <b>Pemasukan Modal All Time:</b> Rp ${Number(d.totalModalAll || 0).toLocaleString('id-ID')}\n` +
      `💰 <b>Total Pemasukan All Time:</b> Rp ${totalMasukAll.toLocaleString('id-ID')}\n` +
      `📅 <b>Omzet Hari Ini:</b> Rp ${Number(d.omzetHari).toLocaleString('id-ID')}\n` +
      `📆 <b>Omzet Bulan Ini:</b> Rp ${Number(d.omzetBulan).toLocaleString('id-ID')}\n` +
      `📈 <b>Omzet Tahun Ini:</b> Rp ${Number(d.omzetTahun).toLocaleString('id-ID')}\n` +
      `💎 <b>Omzet All Time:</b> Rp ${Number(d.omzetAll).toLocaleString('id-ID')}\n` +
      `💸 <b>Pengeluaran All Time:</b> Rp ${Number(d.totalPengeluaranAll).toLocaleString('id-ID')}\n` +
      `👑 <b>Best Seller:</b> ${escapeTgHtml(d.bestSellerName)}`;
  }
  if (cmd === '/stok' || cmd === '/stock') {
    const minAlert = Number(d.settings.MIN_STOCK_ALERT) || 10;
    let reply = `<b>📦 STOK GUDANG FATH AURA</b> (Total: ${d.totalStok} pcs)\n━━━━━━━━━━━━━━━━━━\n`;
    const keys = Object.keys(d.stokMap);
    if (keys.length === 0) return reply + 'Belum ada data stok.';
    keys.forEach(sku => {
      const qty = d.stokMap[sku];
      const warn = qty < minAlert ? ' ⚠️ <i>MENIPIS</i>' : '';
      reply += `• <b>${escapeTgHtml(d.skuNameMap[sku] || sku)}</b> (${escapeTgHtml(sku)}): <b>${qty} pcs</b>${warn}\n`;
    });
    return reply;
  }
  if (cmd === '/agen') {
    let reply = `<b>🤝 STOK DI AGEN</b> (Total: ${d.totalStokAgen} pcs)\n━━━━━━━━━━━━━━━━━━\n`;
    if (d.agentStockList.length === 0) return reply + 'Belum ada stok yang tercatat di agen.';
    d.agentStockList.forEach(item => {
      reply += `• <b>${escapeTgHtml(item.agen)}</b> | ${escapeTgHtml(item.varian)}: Sisa <b>${item.sisa} pcs</b> (Dibawa: ${item.dibawa}, Terjual: ${item.terjual})\n`;
    });
    return reply;
  }
  if (cmd === '/terjual') {
    let reply = `<b>🔥 REKAP TERJUAL PER VARIAN</b>\n━━━━━━━━━━━━━━━━━━\n`;
    const keys = Object.keys(d.salesBySku);
    if (keys.length === 0) return reply + 'Belum ada penjualan tercatat.';
    keys.forEach(s => {
      reply += `• <b>${escapeTgHtml(d.skuNameMap[s] || s)}</b>: ${d.salesBySku[s]} pcs\n`;
    });
    return reply;
  }
  return 'Silakan pilih menu tombol di bawah ini:';
}

async function sendTg(token, chatId, text, replyMarkup) {
  const payload = { chat_id: chatId, text, parse_mode: 'HTML' };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return r.json();
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).json({ ok: true, service: 'Fath Aura Telegram Bot API' });
  }

  const body = req.body || {};
  const supabase = getSupabaseClient(body);
  if (!supabase) {
    return res.status(200).json({ success: false, message: 'SUPABASE_URL / KEY belum dikonfigurasi.' });
  }

  try {
    const settings = await getSettingsMap(supabase);
    const token = String(settings.TELEGRAM_BOT_TOKEN || '').trim();
    const defaultChatId = String(settings.TELEGRAM_CHAT_ID || '').trim();

    // 1. Aksi dari Web App (Test, Set Webhook, Status, Auto-Notif)
    if (body.action) {
      if (!token) return res.status(200).json({ success: false, message: 'Bot Token Telegram belum diisi.' });

      if (body.action === 'send') {
        if (!defaultChatId) return res.status(200).json({ success: false, message: 'Chat ID belum diisi.' });
        const tgRes = await sendTg(token, defaultChatId, body.text);
        return res.status(200).json({ success: Boolean(tgRes.ok), message: tgRes.ok ? 'Terkirim!' : tgRes.description });
      }
      if (body.action === 'test') {
        if (!defaultChatId) return res.status(200).json({ success: false, message: 'Chat ID belum diisi.' });
        const d = await getAggregatedData(supabase);
        const msg = `<b>✅ KONEKSI TELEGRAM FATH AURA BERHASIL!</b>\n━━━━━━━━━━━━━━━━━━\n` +
          `💰 <b>Kas Bersih:</b> Rp ${Number(d.kasBersih).toLocaleString('id-ID')}\n` +
          `📦 <b>Total Stok Gudang:</b> ${d.totalStok} pcs\n` +
          `🤝 <b>Stok di Agen:</b> ${d.totalStokAgen} pcs\n` +
          `👑 <b>Best Seller:</b> ${escapeTgHtml(d.bestSellerName)}\n\nPilih menu tombol di bawah:`;
        const tgRes = await sendTg(token, defaultChatId, msg, getBotInlineKeyboard());
        return res.status(200).json({ success: Boolean(tgRes.ok), message: tgRes.ok ? 'Pesan Telegram berhasil dikirim!' : tgRes.description });
      }
      if (body.action === 'setWebhook') {
        const host = req.headers.host;
        const webhookUrl = body.webhookUrl || `https://${host}/api/telegram`;
        const r = await fetch(`https://api.telegram.org/bot${token}/setWebhook?url=${encodeURIComponent(webhookUrl)}&drop_pending_updates=true`);
        const json = await r.json();
        return res.status(200).json({ success: Boolean(json.ok), message: json.ok ? `Webhook aktif ke: ${webhookUrl}` : json.description });
      }
      if (body.action === 'status') {
        const r = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`);
        const json = await r.json();
        const url = json.result && json.result.url ? json.result.url : 'Belum aktif';
        const pending = json.result ? json.result.pending_update_count : 0;
        const err = (json.result && json.result.last_error_message) ? `\nError: ${json.result.last_error_message}` : '';
        return res.status(200).json({ success: true, message: `Webhook: ${url} | Antrean: ${pending}${err}` });
      }
    }

    // 2. Webhook masuk langsung dari Server Telegram
    if (!token) return res.status(200).send('OK');

    if (body.callback_query) {
      const cbq = body.callback_query;
      await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callback_query_id: cbq.id })
      });
      const chatId = cbq.message.chat.id;
      const map = {
        cb_laporan: '/laporan',
        cb_lap_harian: '/harian',
        cb_lap_bulanan: '/bulanan',
        cb_lap_tahunan: '/tahunan',
        cb_stok: '/stok',
        cb_agen: '/agen',
        cb_terjual: '/terjual'
      };
      const cmd = map[cbq.data] || '/menu';
      const reply = await buildReply(supabase, cmd);
      await sendTg(token, chatId, reply, getBotInlineKeyboard());
    } else if (body.message && body.message.text) {
      const raw = String(body.message.text || '').trim();
      if (raw.charAt(0) === '/') {
        const lower = raw.toLowerCase();
        let cmd = lower.split(/\s+/)[0].split('@')[0];
        if (cmd === '/cek') cmd = lower.includes('agen') ? '/agen' : '/stok';
        const reply = await buildReply(supabase, cmd);
        await sendTg(token, body.message.chat.id, reply, getBotInlineKeyboard());
      }
    }

    return res.status(200).send('OK');
  } catch (err) {
    console.error('Telegram API error:', err);
    return res.status(200).send('OK');
  }
};
