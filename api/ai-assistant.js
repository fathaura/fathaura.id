const { createClient } = require('@supabase/supabase-js');

function getSupabaseClient(body) {
  const url = process.env.SUPABASE_URL || (body && body.sbUrl) || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || (body && body.sbKey) || '';
  if (!url || !key) return null;
  return createClient(url, key);
}

function getWibToday() {
  const wib = new Date(Date.now() + 7 * 3600 * 1000);
  const iso = wib.toISOString();
  return { day: iso.slice(0, 10), month: iso.slice(0, 7), year: iso.slice(0, 4) };
}

async function loadBusinessSnapshot(supabase) {
  const [setRes, prodRes, agRes, txRes] = await Promise.all([
    supabase.from('settings').select('key, value'),
    supabase.from('products').select('*').order('sku'),
    supabase.from('agent_stock').select('*'),
    supabase.from('transactions').select('*').order('id', { ascending: false }).limit(1000)
  ]);

  const settings = {};
  (setRes.data || []).forEach(r => { settings[r.key] = r.value; });
  const minAlert = Number(settings.MIN_STOCK_ALERT) || 10;
  const wib = getWibToday();

  let kasBersih = 0, mpPendingKotor = 0, mpPendingAdmin = 0, mpPendingBersih = 0;
  let omzetHari = 0, omzetBulan = 0, adsSpent = 0, totalStok = 0, totalStokAgen = 0;
  const salesBySku = {};
  const products = (prodRes.data || []).map(p => {
    const stok = Number(p.stok_gudang) || 0;
    totalStok += stok;
    salesBySku[p.sku] = 0;
    return {
      sku: p.sku,
      nama: p.nama || p.sku,
      stok,
      hpp: Number(p.hpp) || 0,
      ukuran: p.ukuran || '30ml',
      priceShopee: Number(settings[`PRICE_${p.sku}_Shopee`] || 0),
      priceTiktok: Number(settings[`PRICE_${p.sku}_TikTok Shop`] || 0),
      priceOffline: Number(settings[`PRICE_${p.sku}_Offline`] || settings[`PRICE_${p.sku}_Offline Store`] || 0)
    };
  });

  (agRes.data || []).forEach(a => {
    totalStokAgen += Number(a.sisa) || 0;
  });

  (txRes.data || []).forEach(t => {
    const jenis = String(t.jenis || '');
    const kotor = Number(t.kotor) || 0;
    const admin = Number(t.admin) || 0;
    const bersih = Number(t.bersih) || 0;
    const qty = Number(t.qty) || 0;

    if (jenis.includes('Pemasukan Modal')) {
      kasBersih += kotor;
    } else if (jenis === 'Penjualan Masuk' || jenis === 'Penjualan Agen') {
      kasBersih += bersih;
      if (t.tx_date === wib.day) omzetHari += kotor;
      if (t.tx_month === wib.month) omzetBulan += kotor;
      if (t.sku && t.sku !== '-') salesBySku[t.sku] = (salesBySku[t.sku] || 0) + qty;
    } else if (jenis === 'Penjualan Marketplace (Pending)') {
      mpPendingKotor += kotor;
      mpPendingAdmin += admin;
      mpPendingBersih += bersih;
      if (t.sku && t.sku !== '-') salesBySku[t.sku] = (salesBySku[t.sku] || 0) + qty;
    } else if (jenis === 'Biaya Ads / Iklan' || jenis === 'Pengeluaran Operasional') {
      kasBersih -= kotor;
      if (jenis === 'Biaya Ads / Iklan') adsSpent += kotor;
    }
  });

  const sortedBySales = [...products].sort((a, b) => (salesBySku[b.sku] || 0) - (salesBySku[a.sku] || 0));
  const bestSeller = sortedBySales[0] || null;
  const lowStock = products.filter(p => p.stok < minAlert);
  const adsBudget = Number(settings.ADS_BUDGET) || 0;

  return {
    settings,
    wib,
    kasBersih,
    mpPendingKotor,
    mpPendingAdmin,
    mpPendingBersih,
    omzetHari,
    omzetBulan,
    adsBudget,
    adsSpent,
    adsRemaining: adsBudget - adsSpent,
    totalStok,
    totalStokAgen,
    minAlert,
    products,
    salesBySku,
    bestSeller,
    lowStock
  };
}

function buildLocalFallbackReply(prompt, snap, includeFinance) {
  const q = String(prompt || '').toLowerCase();
  const rp = n => `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
  const top = snap.bestSeller ? `${snap.bestSeller.nama} (${snap.salesBySku[snap.bestSeller.sku] || 0} pcs terjual)` : 'Belum ada data';

  if (q.includes('stok') || q.includes('menipis') || q.includes('gudang') || q.includes('analisa')) {
    const lowList = snap.lowStock.length > 0
      ? snap.lowStock.map(p => `• ${p.nama} (${p.sku}): sisa ${p.stok} pcs`).join('\n')
      : '• Semua varian aman di atas batas minimum.';
    let txt = `**Ringkasan Operasional Fath Aura (${snap.wib.day})**\n` +
      `• Total Stok Gudang: **${snap.totalStok} pcs** | Di Agen: **${snap.totalStokAgen} pcs**\n` +
      `• Best Seller: **${top}**\n\n` +
      `**Stok Menipis (< ${snap.minAlert} pcs):**\n${lowList}`;
    if (includeFinance) {
      txt += `\n\n**Ringkasan Keuangan:**\n` +
        `• Kas Bersih (Sudah Cair): **${rp(snap.kasBersih)}**\n` +
        `• Potensi Marketplace (Belum Tarik): **${rp(snap.mpPendingBersih)}** (Kotor: ${rp(snap.mpPendingKotor)}, Potongan: ${rp(snap.mpPendingAdmin)})\n` +
        `• Omzet Hari Ini: **${rp(snap.omzetHari)}** | Bulan Ini: **${rp(snap.omzetBulan)}**\n` +
        `• Sisa Budget Iklan: **${rp(snap.adsRemaining)}**`;
    }
    return txt;
  }

  if (q.includes('promo') || q.includes('tiktok') || q.includes('shopee') || q.includes('konten') || q.includes('skrip')) {
    const p = snap.bestSeller || snap.products[0] || { nama: 'Fath Aura Signature', ukuran: '30ml' };
    return `**Ide Konten & Promo Cepat untuk ${p.nama} (${p.ukuran})**\n\n` +
      `1. **Hook Video 3 Detik (TikTok / Shopee Video):**\n` +
      `   *"Jangan pakai parfum ini kalau nggak mau ditanya orang pakai wangi apa!"*\n` +
      `2. **Isi Video (15–20 detik):**\n` +
      `   Tunjukkan semprotan di pergelangan tangan & kerah baju, jelaskan ketahanan 8–12 jam untuk aktivitas kerja/kuliah/hangout.\n` +
      `3. **Penawaran (CTA):**\n` +
      `   Buat paket **Buy 2 Hemat** atau **Discovery Set** + voucher khusus penonton Live agar konversi checkout naik.\n\n` +
      `*(Tips: Tambahkan ` + '`GEMINI_API_KEY`' + ` di Pengaturan atau Vercel Env agar Asisten AI bisa membuat skrip & strategi custom sesuai pertanyaan bebas Anda.)*`;
  }

  if (q.includes('harga') || q.includes('roas') || q.includes('diskon') || q.includes('margin') || q.includes('untung')) {
    const feeSh = Number(snap.settings.FEE_Shopee || 8);
    const feeTt = Number(snap.settings['FEE_TikTok Shop'] || 6.5);
    const lines = snap.products.slice(0, 6).map(p => {
      const jual = p.priceShopee || p.priceTiktok || p.priceOffline || (p.hpp * 2.5);
      const netSh = jual * (1 - feeSh / 100);
      const profit = netSh - p.hpp;
      const bepRoas = profit > 0 ? (jual / profit).toFixed(2) : '-';
      return `• **${p.nama}** (HPP ${rp(p.hpp)}): Jual ${rp(jual)} → Est. Bersih Shopee ${rp(netSh)} → Profit ${rp(profit)} (BEP ROAS: **${bepRoas}x**)`;
    }).join('\n');
    return `**Analisa Margin & Target ROAS Iklan (Fee Shopee ${feeSh}% / TikTok ${feeTt}%):**\n${lines || 'Belum ada data produk.'}\n\nAgar iklan aman & profit, targetkan ROAS minimal **1.5x dari BEP ROAS**.`;
  }

  return `Halo! Saya **Asisten AI Fath Aura**. Saat ini saya terhubung langsung ke data gudang (${snap.totalStok} pcs) & penjualan Anda.\n\n` +
    `• Best Seller saat ini: **${top}**\n` +
    (includeFinance ? `• Kas Bersih: **${rp(snap.kasBersih)}** | Potensi Marketplace Pending: **${rp(snap.mpPendingBersih)}**\n\n` : '\n') +
    `Silakan klik tombol cepat di atas atau isi **Gemini API Key** di menu **Pengaturan & Bot** agar saya bisa menjawab pertanyaan bebas secara penuh.`;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).json({ ok: true, service: 'Fath Aura AI Assistant' });
  }

  const body = req.body || {};
  const prompt = String(body.prompt || '').trim();
  if (!prompt) {
    return res.status(400).json({ success: false, message: 'Pertanyaan tidak boleh kosong.' });
  }

  const supabase = getSupabaseClient(body);
  if (!supabase) {
    return res.status(200).json({ success: false, message: 'Koneksi database Supabase belum tersedia.' });
  }

  try {
    const snap = await loadBusinessSnapshot(supabase);
    const includeFinance = body.includeFinance !== false;
    const apiKey = String(process.env.GEMINI_API_KEY || snap.settings.GEMINI_API_KEY || '').trim();

    if (!apiKey) {
      const fallback = buildLocalFallbackReply(prompt, snap, includeFinance);
      return res.status(200).json({ success: true, mode: 'local', reply: fallback });
    }

    const prodLines = snap.products.map(p =>
      `- ${p.nama} (${p.sku}, ${p.ukuran}): stok=${p.stok} pcs, terjual=${snap.salesBySku[p.sku] || 0} pcs` +
      (includeFinance ? `, HPP=Rp${p.hpp}, HargaShopee=Rp${p.priceShopee}, HargaTikTok=Rp${p.priceTiktok}` : '')
    ).join('\n');

    const systemContext =
      `Kamu adalah Asisten AI resmi bisnis parfum "Fath Aura". Jawablah dengan bahasa Indonesia yang natural, ramah, jelas, dan langsung ke poin praktis seperti rekan kerja profesional.\n` +
      `Aturan format: gunakan paragraf singkat, poin bernomor atau bullet yang rapi, dan hindari menulis tag HTML mentah seperti <br>.\n` +
      `Tanggal hari ini (WIB): ${snap.wib.day}\n` +
      `Total Stok Gudang: ${snap.totalStok} pcs | Stok di Agen: ${snap.totalStokAgen} pcs\n` +
      `Best Seller: ${snap.bestSeller ? `${snap.bestSeller.nama} (${snap.salesBySku[snap.bestSeller.sku] || 0} pcs)` : '-'}\n` +
      (includeFinance
        ? `Kas Bersih (Sudah Cair): Rp ${snap.kasBersih}\n` +
          `Potensi Marketplace Belum Ditarik: Bersih Rp ${snap.mpPendingBersih} (Kotor Rp ${snap.mpPendingKotor}, Potongan Rp ${snap.mpPendingAdmin})\n` +
          `Omzet Hari Ini: Rp ${snap.omzetHari} | Omzet Bulan Ini: Rp ${snap.omzetBulan}\n` +
          `Sisa Anggaran Iklan: Rp ${snap.adsRemaining}\n` +
          `Fee Shopee: ${snap.settings.FEE_Shopee || 8}% | Fee TikTok Shop: ${snap.settings['FEE_TikTok Shop'] || 6.5}%\n`
        : `(Mode Non-Keuangan: jangan sebutkan nominal kas/omzet/HPP)\n`) +
      `\nDaftar Produk:\n${prodLines || '(belum ada produk)'}`;

    const history = Array.isArray(body.history) ? body.history.slice(-6) : [];
    let replyText = '';
    let providerErr = '';

    if (apiKey.startsWith('gsk_') || apiKey.startsWith('sk-or-')) {
      const isGroq = apiKey.startsWith('gsk_');
      const endpoint = isGroq
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://openrouter.ai/api/v1/chat/completions';
      const candidateModels = isGroq
        ? ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant']
        : ['meta-llama/llama-3.3-70b-instruct:free', 'google/gemma-3-27b-it:free'];
      const messages = [
        { role: 'system', content: systemContext },
        ...history.map(m => ({ role: m.role === 'model' ? 'assistant' : 'user', content: String(m.text || '') })),
        { role: 'user', content: prompt }
      ];
      for (const model of candidateModels) {
        const oaRes = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
          },
          body: JSON.stringify({ model, messages, temperature: 0.7, max_tokens: 4096 })
        });
        const oaJson = await oaRes.json();
        replyText = oaJson?.choices?.[0]?.message?.content || '';
        if (replyText) break;
        providerErr = oaJson?.error?.message || 'Tidak ada respons';
      }
    } else {
      const contents = history.map(m => ({
        role: m.role === 'model' ? 'model' : 'user',
        parts: [{ text: String(m.text || '') }]
      }));
      contents.push({ role: 'user', parts: [{ text: prompt }] });

      const geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: systemContext }] },
            contents,
            generationConfig: { temperature: 0.7, maxOutputTokens: 4096 }
          })
        }
      );
      const json = await geminiRes.json();
      replyText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (!replyText) providerErr = json?.error?.message || 'Tidak ada respons';
    }

    if (!replyText) {
      const fallback = buildLocalFallbackReply(prompt, snap, includeFinance);
      return res.status(200).json({
        success: true,
        mode: 'local_fallback',
        reply: fallback + `\n\n*(Catatan AI API: ${providerErr})*`
      });
    }

    return res.status(200).json({ success: true, mode: 'ai', reply: replyText });
  } catch (err) {
    console.error('AI Assistant error:', err);
    return res.status(200).json({ success: false, message: err.message });
  }
};
