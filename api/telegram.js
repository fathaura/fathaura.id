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

function getWibNow(offsetDays) {
  const now = new Date();
  const shiftMs = (7 * 60 * 60 * 1000) + ((offsetDays || 0) * 86400000);
  const wib = new Date(now.getTime() + shiftMs);
  const iso = wib.toISOString();
  return {
    day: iso.slice(0, 10),
    month: iso.slice(0, 7),
    year: iso.slice(0, 4),
    time: iso.slice(11, 19),
    dateObj: wib
  };
}

function getWibWeekRange() {
  const wib = getWibNow();
  const d = wib.dateObj;
  const day = d.getUTCDay() || 7;
  const mon = new Date(d.getTime() - (day - 1) * 86400000);
  const sun = new Date(mon.getTime() + 6 * 86400000);
  return { start: mon.toISOString().slice(0, 10), end: sun.toISOString().slice(0, 10) };
}

function getBotInlineKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: '📊 Laporan All', callback_data: 'cb_laporan' },
        { text: '📅 Lap. Harian', callback_data: 'cb_lap_harian' }
      ],
      [
        { text: '🗓️ Lap. Mingguan', callback_data: 'cb_lap_mingguan' },
        { text: '📆 Lap. Bulanan', callback_data: 'cb_lap_bulanan' }
      ],
      [
        { text: '📈 Lap. Tahunan', callback_data: 'cb_lap_tahunan' },
        { text: '📋 Daily Detail', callback_data: 'cb_daily' }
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
  let totalModalAll = 0, kasBersih = 0, totalPengeluaranAll = 0, totalAdsSpent = 0;
  let mpPendingKotor = 0, mpPendingBersih = 0;
  let omzetAll = 0, omzetTahun = 0, omzetBulan = 0, omzetHari = 0;
  const stokMap = {}, skuNameMap = {}, hppMap = {}, salesBySku = {};
  let totalStok = 0, totalStokAgen = 0, totalHppStok = 0, totalHppTerjualAll = 0;

  (prodRes.data || []).forEach(p => {
    const qty = Number(p.stok_gudang) || 0;
    const hpp = Number(p.hpp) || 0;
    stokMap[p.sku] = qty;
    skuNameMap[p.sku] = p.nama || p.sku;
    hppMap[p.sku] = hpp;
    salesBySku[p.sku] = 0;
    totalStok += qty;
    totalHppStok += qty * hpp;
  });

  const agentStockList = (agStockRes.data || []).map(a => {
    const sisa = Number(a.sisa) || 0;
    totalStokAgen += sisa;
    totalHppStok += sisa * (hppMap[a.sku] || 0);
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
        totalHppTerjualAll += qty * (hppMap[t.sku] || 0);
      }
    } else if (jenis === 'Penjualan Marketplace (Pending)') {
      mpPendingKotor += kotor;
      mpPendingBersih += bersih;
      if (t.sku && t.sku !== '-') {
        salesBySku[t.sku] = (salesBySku[t.sku] || 0) + qty;
        totalHppTerjualAll += qty * (hppMap[t.sku] || 0);
      }
    } else if (jenis === 'Biaya Ads / Iklan' || jenis === 'Pengeluaran Operasional') {
      kasBersih -= kotor;
      if (jenis === 'Biaya Ads / Iklan') totalAdsSpent += kotor;
      totalPengeluaranAll += kotor;
    }
  });

  let topSku = '', maxQty = -1;
  Object.keys(salesBySku).forEach(k => {
    if (salesBySku[k] > maxQty) { maxQty = salesBySku[k]; topSku = k; }
  });
  const bestSellerName = (topSku && maxQty > 0) ? (skuNameMap[topSku] || topSku) : '-';
  const adsBudget = Number(settings.ADS_BUDGET) || 0;
  const adsRemaining = adsBudget - totalAdsSpent;

  return {
    settings, wib, totalModalAll, kasBersih, totalPengeluaranAll,
    mpPendingKotor, mpPendingBersih,
    omzetAll, omzetTahun, omzetBulan, omzetHari,
    stokMap, skuNameMap, hppMap, salesBySku, totalStok, totalStokAgen,
    totalHppStok, totalHppTerjualAll, adsBudget, adsSpent: totalAdsSpent, adsRemaining,
    agentStockList, bestSellerName, transactions
  };
}

function buildPeriodReportText(d, periodType) {
  const weekRange = getWibWeekRange();
  const filterVal = periodType === 'harian' ? d.wib.day
    : (periodType === 'mingguan' ? `${weekRange.start} s/d ${weekRange.end}`
    : (periodType === 'bulanan' ? d.wib.month : d.wib.year));
  let omzet = 0, bersih = 0, keluar = 0, modal = 0, pcsTotal = 0, hppTerjual = 0;
  const soldBySku = {};
  Object.keys(d.stokMap).forEach(k => { soldBySku[k] = 0; });

  d.transactions.forEach(t => {
    let match = true;
    if (periodType === 'harian') match = (t.tx_date === filterVal);
    else if (periodType === 'mingguan') match = (t.tx_date >= weekRange.start && t.tx_date <= weekRange.end);
    else if (periodType === 'bulanan') match = (t.tx_month === filterVal);
    else if (periodType === 'tahunan') match = (t.tx_year === filterVal);
    if (!match) return;

    const jenis = String(t.jenis || '');
    const kotor = Number(t.kotor) || 0;
    const nBersih = Number(t.bersih) || 0;
    const qty = Number(t.qty) || 0;

    if (jenis === 'Penjualan Masuk' || jenis === 'Penjualan Agen') {
      omzet += kotor; bersih += nBersih; pcsTotal += qty;
      if (t.sku && t.sku !== '-') {
        soldBySku[t.sku] = (soldBySku[t.sku] || 0) + qty;
        hppTerjual += qty * (d.hppMap[t.sku] || 0);
      }
    } else if (jenis === 'Penjualan Marketplace (Pending)') {
      mpPendingKotor += kotor;
      mpPendingBersih += bersih;
      if (t.sku && t.sku !== '-') {
        salesBySku[t.sku] = (salesBySku[t.sku] || 0) + qty;
        totalHppTerjualAll += qty * (hppMap[t.sku] || 0);
      }
    } else if (jenis === 'Biaya Ads / Iklan' || jenis === 'Pengeluaran Operasional') {
      keluar += kotor;
    } else if (jenis.includes('Pemasukan Modal')) {
      modal += kotor;
    }
  });

  const titleMap = {
    harian: `LAPORAN HARIAN (${filterVal})`,
    mingguan: `LAPORAN MINGGUAN (${filterVal})`,
    bulanan: `LAPORAN BULANAN (${filterVal})`,
    tahunan: `LAPORAN TAHUNAN (${filterVal})`
  };

  let msg = `<b>📊 ${titleMap[periodType] || 'LAPORAN FATH AURA'}</b>\n` +
    `🕒 Dikirim Pukul: <b>${d.wib.time} WIB</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `🏦 <b>Saldo Kas Bersih Saat Ini:</b> Rp ${Number(d.kasBersih).toLocaleString('id-ID')}\n` +
    (d.mpPendingBersih > 0 ? `⏳ <b>Potensi Marketplace (Belum Tarik):</b> Rp ${Number(d.mpPendingBersih).toLocaleString('id-ID')} (Kotor: Rp ${Number(d.mpPendingKotor).toLocaleString('id-ID')})\n` : '') +
    `💰 <b>Omzet Periode:</b> Rp ${Number(omzet).toLocaleString('id-ID')}\n` +
    `✅ <b>Penjualan Bersih:</b> Rp ${Number(bersih).toLocaleString('id-ID')}\n` +
    `🏷️ <b>Total HPP Terjual:</b> Rp ${Number(hppTerjual).toLocaleString('id-ID')}\n` +
    `💸 <b>Pengeluaran:</b> Rp ${Number(keluar).toLocaleString('id-ID')}\n` +
    (modal > 0 ? `📥 <b>Modal Masuk:</b> Rp ${Number(modal).toLocaleString('id-ID')}\n` : '') +
    `📢 <b>Sisa Biaya Iklan:</b> Rp ${Number(d.adsRemaining).toLocaleString('id-ID')}\n\n` +
    `<b>📦 STOK & PENJUALAN (${pcsTotal} pcs terjual):</b>\n`;

  Object.keys(d.stokMap).forEach(sku => {
    const nama = escapeTgHtml(d.skuNameMap[sku] || sku);
    msg += `• <b>${nama}</b>: Laku <b>${soldBySku[sku] || 0}</b> pcs | Sisa Gudang: <b>${d.stokMap[sku]}</b> pcs\n`;
  });
  return msg;
}

function buildDetailedDailyReport(d, targetDay) {
  const dayStr = targetDay || d.wib.day;
  let totalPcs = 0, totalKotor = 0, totalAdmin = 0, totalBersih = 0, totalHpp = 0;
  const bySku = {};
  const byChannel = {};

  d.transactions.forEach(t => {
    if (t.tx_date !== dayStr) return;
    if (t.jenis !== 'Penjualan Masuk' && t.jenis !== 'Penjualan Agen') return;

    const qty = Number(t.qty) || 0;
    const kotor = Number(t.kotor) || 0;
    const admin = Number(t.admin) || 0;
    const bersih = Number(t.bersih) || 0;
    const sku = t.sku || '-';
    let ch = (t.channel && t.channel !== '-') ? t.channel : 'Offline';
    if (ch === 'Offline Store') ch = 'Offline';

    totalPcs += qty;
    totalKotor += kotor;
    totalAdmin += admin;
    totalBersih += bersih;
    if (sku && sku !== '-') totalHpp += qty * (d.hppMap[sku] || 0);

    if (!bySku[sku]) bySku[sku] = { pcs: 0, kotor: 0, bersih: 0 };
    bySku[sku].pcs += qty;
    bySku[sku].kotor += kotor;
    bySku[sku].bersih += bersih;

    if (!byChannel[ch]) byChannel[ch] = { pcs: 0, kotor: 0, bersih: 0 };
    byChannel[ch].pcs += qty;
    byChannel[ch].kotor += kotor;
    byChannel[ch].bersih += bersih;
  });

  let msg = `<b>🌅 DAILY REPORT PENJUALAN FATH AURA</b>\n` +
    `📅 Tanggal Laporan: <b>${dayStr}</b>\n` +
    `🕒 Dikirim Pukul: <b>${d.wib.time} WIB</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `🛍️ <b>Total Terjual:</b> ${totalPcs} pcs\n` +
    `💰 <b>Omzet Kotor:</b> Rp ${totalKotor.toLocaleString('id-ID')}\n` +
    `📉 <b>Potongan Admin:</b> Rp ${totalAdmin.toLocaleString('id-ID')}\n` +
    `✅ <b>Penjualan Bersih:</b> Rp ${totalBersih.toLocaleString('id-ID')}\n` +
    `🏷️ <b>Total HPP Terjual:</b> Rp ${totalHpp.toLocaleString('id-ID')}\n\n`;

  msg += `<b>🧪 DETAIL VARIAN TERJUAL:</b>\n`;
  const skuKeys = Object.keys(bySku);
  if (skuKeys.length === 0) {
    msg += `• Tidak ada penjualan varian pada tanggal ini.\n`;
  } else {
    skuKeys.forEach(s => {
      const nama = escapeTgHtml(d.skuNameMap[s] || s);
      msg += `• <b>${nama}</b>: ${bySku[s].pcs} pcs — Rp ${bySku[s].kotor.toLocaleString('id-ID')}\n`;
    });
  }

  msg += `\n<b>🏪 DETAIL CHANNEL (MARKETPLACE / OFFLINE):</b>\n`;
  const chKeys = Object.keys(byChannel);
  if (chKeys.length === 0) {
    msg += `• Belum ada transaksi channel.\n`;
  } else {
    chKeys.forEach(c => {
      const tag = (c.toLowerCase().includes('offline') || c.toLowerCase().includes('agen')) ? '🏠' : '🛒';
      msg += `${tag} <b>${escapeTgHtml(c)}</b>: ${byChannel[c].pcs} pcs — Rp ${byChannel[c].kotor.toLocaleString('id-ID')} (Bersih: Rp ${byChannel[c].bersih.toLocaleString('id-ID')})\n`;
    });
  }

  msg += `\n🏦 <b>Saldo Kas Bersih:</b> Rp ${Number(d.kasBersih).toLocaleString('id-ID')}\n` +
    (d.mpPendingBersih > 0 ? `⏳ <b>Potensi Marketplace (Belum Tarik):</b> Rp ${Number(d.mpPendingBersih).toLocaleString('id-ID')} (Kotor: Rp ${Number(d.mpPendingKotor).toLocaleString('id-ID')})\n` : '') +
    `📢 <b>Sisa Biaya Iklan:</b> Rp ${Number(d.adsRemaining).toLocaleString('id-ID')}\n` +
    `📦 <b>Sisa Stok Gudang:</b> ${d.totalStok} pcs (Nilai HPP: Rp ${Number(d.totalHppStok).toLocaleString('id-ID')})`;
  return msg;
}

async function buildReply(supabase, cmd) {
  const d = await getAggregatedData(supabase);
  if (cmd === '/start' || cmd === '/help' || cmd === '/menu') {
    return '<b>🌟 FATH AURA BOT MONITOR</b>\n\nSilakan langsung klik tombol menu di bawah ini:';
  }
  if (cmd === '/daily') return buildDetailedDailyReport(d, d.wib.day);
  if (cmd === '/harian') return buildPeriodReportText(d, 'harian');
  if (cmd === '/mingguan') return buildPeriodReportText(d, 'mingguan');
  if (cmd === '/bulanan') return buildPeriodReportText(d, 'bulanan');
  if (cmd === '/tahunan') return buildPeriodReportText(d, 'tahunan');
  if (cmd === '/laporan' || cmd === '/ringkasan') {
    const totalMasukAll = Number(d.totalModalAll || 0) + Number(d.omzetAll || 0);
    return `<b>📊 LAPORAN FATH AURA</b>\n` +
      `🕒 Dikirim Pukul: <b>${d.wib.time} WIB</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `🏦 <b>Kas Bersih:</b> Rp ${Number(d.kasBersih).toLocaleString('id-ID')}\n` +
      (d.mpPendingBersih > 0 ? `⏳ <b>Potensi Marketplace (Belum Tarik):</b> Rp ${Number(d.mpPendingBersih).toLocaleString('id-ID')} (Kotor: Rp ${Number(d.mpPendingKotor).toLocaleString('id-ID')})\n` : '') +
      `📥 <b>Pemasukan Modal All Time:</b> Rp ${Number(d.totalModalAll || 0).toLocaleString('id-ID')}\n` +
      `💰 <b>Total Pemasukan All Time:</b> Rp ${totalMasukAll.toLocaleString('id-ID')}\n` +
      `📅 <b>Omzet Hari Ini:</b> Rp ${Number(d.omzetHari).toLocaleString('id-ID')}\n` +
      `📆 <b>Omzet Bulan Ini:</b> Rp ${Number(d.omzetBulan).toLocaleString('id-ID')}\n` +
      `📈 <b>Omzet Tahun Ini:</b> Rp ${Number(d.omzetTahun).toLocaleString('id-ID')}\n` +
      `💎 <b>Omzet All Time:</b> Rp ${Number(d.omzetAll).toLocaleString('id-ID')}\n` +
      `💸 <b>Pengeluaran All Time:</b> Rp ${Number(d.totalPengeluaranAll).toLocaleString('id-ID')}\n` +
      `🏷️ <b>Total HPP Terjual (All Time):</b> Rp ${Number(d.totalHppTerjualAll).toLocaleString('id-ID')}\n` +
      `📦 <b>Total Nilai HPP Stok:</b> Rp ${Number(d.totalHppStok).toLocaleString('id-ID')}\n` +
      `📢 <b>Sisa Biaya Iklan:</b> Rp ${Number(d.adsRemaining).toLocaleString('id-ID')}\n` +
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
  // Cron otomatis jam 06:00 WIB (23:00 UTC)
  if (req.method === 'GET' && req.query && req.query.cron === 'daily') {
    const supabase = getSupabaseClient(null);
    if (!supabase) return res.status(200).json({ ok: false, error: 'Missing Supabase env' });
    const settings = await getSettingsMap(supabase);
    const token = String(settings.TELEGRAM_BOT_TOKEN || '').trim();
    const chatId = String(settings.TELEGRAM_CHAT_ID || '').trim();
    if (!token || !chatId) return res.status(200).json({ ok: false, error: 'Missing Telegram settings' });

    const d = await getAggregatedData(supabase);
    const yesterday = getWibNow(-1).day;
    const report = buildDetailedDailyReport(d, yesterday);
    const tgRes = await sendTg(token, chatId, report, getBotInlineKeyboard());
    return res.status(200).json({ ok: Boolean(tgRes.ok), date: yesterday });
  }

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
      if (body.action === 'sendDailyReport') {
        if (!defaultChatId) return res.status(200).json({ success: false, message: 'Chat ID belum diisi.' });
        const d = await getAggregatedData(supabase);
        const target = body.date || d.wib.day;
        const msg = buildDetailedDailyReport(d, target);
        const tgRes = await sendTg(token, defaultChatId, msg, getBotInlineKeyboard());
        return res.status(200).json({ success: Boolean(tgRes.ok), message: tgRes.ok ? `Daily Report (${target}) berhasil dikirim!` : tgRes.description });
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
        cb_lap_mingguan: '/mingguan',
        cb_lap_bulanan: '/bulanan',
        cb_lap_tahunan: '/tahunan',
        cb_stok: '/stok',
        cb_agen: '/agen',
        cb_terjual: '/terjual',
        cb_daily: '/daily'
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
