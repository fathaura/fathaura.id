// ============================================================================
// SUPABASE + VERCEL ADAPTER FOR FATH AURA MANAGEMENT SYSTEM
// Drop-in replacement for google.script.run + Realtime Chat + Telegram Webhook
// ============================================================================
(function () {
  let sbClient = null;
  let sbConfig = { url: '', key: '' };
  let realtimeSubscribed = false;

  function getWibParts(dateObj) {
    const d = dateObj || new Date();
    const wib = new Date(d.getTime() + 7 * 60 * 60 * 1000);
    const iso = wib.toISOString();
    return {
      timestamp: iso.slice(0, 10) + ' ' + iso.slice(11, 19),
      date: iso.slice(0, 10),
      month: iso.slice(0, 7),
      year: iso.slice(0, 4)
    };
  }

  function escapeTgHtml(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  async function ensureSupabase() {
    if (sbClient) return sbClient;

    // 1. Cek localStorage dulu
    let url = localStorage.getItem('FA_SB_URL') || '';
    let key = localStorage.getItem('FA_SB_KEY') || '';

    // 2. Jika kosong, ambil dari Vercel /api/config
    if (!url || !key) {
      try {
        const res = await fetch('/api/config');
        if (res.ok) {
          const cfg = await res.json();
          if (cfg.supabaseUrl && cfg.supabaseAnonKey) {
            url = cfg.supabaseUrl;
            key = cfg.supabaseAnonKey;
          }
        }
      } catch (e) {}
    }

    if (!url || !key) {
      showSupabaseSetupPrompt();
      throw new Error('Koneksi Supabase belum dikonfigurasi.');
    }

    sbConfig = { url, key };
    sbClient = window.supabase.createClient(url, key);
    setupRealtimeChat();
    return sbClient;
  }

  function setupRealtimeChat() {
    if (realtimeSubscribed || !sbClient) return;
    realtimeSubscribed = true;
    try {
      sbClient
        .channel('fa_chat_realtime')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, function () {
          if (typeof window.pollChatNotifications === 'function') window.pollChatNotifications();
          const drawer = document.getElementById('modalChatDrawer');
          if (drawer && !drawer.classList.contains('hidden') && typeof window.refreshActiveChatRoom === 'function') {
            window.refreshActiveChatRoom(true);
          }
        })
        .subscribe();
    } catch (e) {}
  }

  function showSupabaseSetupPrompt() {
    if (document.getElementById('modalSbSetup')) {
      document.getElementById('modalSbSetup').classList.remove('hidden');
      return;
    }
    const div = document.createElement('div');
    div.id = 'modalSbSetup';
    div.className = 'fixed inset-0 bg-slate-900/80 z-[120] flex items-center justify-center p-4';
    div.innerHTML = `
      <div class="bg-white w-full max-w-md rounded-2xl p-5 shadow-2xl space-y-3 text-xs">
        <h3 class="font-bold text-base text-slate-800">Hubungkan Database Supabase</h3>
        <p class="text-slate-500">Masukkan Project URL & Anon Key Supabase Anda (atau atur Environment Variables <code>SUPABASE_URL</code> & <code>SUPABASE_ANON_KEY</code> di Vercel).</p>
        <div>
          <label class="font-semibold text-slate-600 block mb-1">Supabase Project URL</label>
          <input id="inpSbUrl" type="text" placeholder="https://xxxx.supabase.co" class="w-full border rounded-lg p-2.5">
        </div>
        <div>
          <label class="font-semibold text-slate-600 block mb-1">Supabase Anon Key</label>
          <input id="inpSbKey" type="text" placeholder="eyJhbGci..." class="w-full border rounded-lg p-2.5">
        </div>
        <button id="btnSaveSbSetup" class="w-full bg-amber-500 hover:bg-amber-600 text-slate-900 font-bold py-2.5 rounded-lg">Simpan & Hubungkan</button>
      </div>
    `;
    document.body.appendChild(div);
    document.getElementById('btnSaveSbSetup').onclick = function () {
      const u = document.getElementById('inpSbUrl').value.trim();
      const k = document.getElementById('inpSbKey').value.trim();
      if (!u || !k) return;
      localStorage.setItem('FA_SB_URL', u);
      localStorage.setItem('FA_SB_KEY', k);
      location.reload();
    };
  }

  async function recordAuditLog(sb, username, role, activity, detail) {
    try {
      const wib = getWibParts();
      await sb.from('audit_logs').insert({
        timestamp: wib.timestamp,
        username: username || 'Guest',
        role: role || '-',
        activity,
        detail: detail || ''
      });
    } catch (e) {}
  }

  async function getSettingsMap(sb) {
    const { data } = await sb.from('settings').select('key, value');
    const map = {
      ADS_BUDGET: 10000000,
      FEE_Shopee: 8,
      'FEE_TikTok Shop': 6.5,
      FEE_Tokopedia: 6,
      'FEE_Offline': 0,
      APP_LOGO_URL: '',
      TELEGRAM_BOT_TOKEN: '',
      TELEGRAM_CHAT_ID: '',
      TELEGRAM_AUTO_NOTIFY: 'true',
      MIN_STOCK_ALERT: 10
    };
    (data || []).forEach(r => { map[r.key] = r.value; });
    return map;
  }

  async function callTelegramApi(payload) {
    const res = await fetch('/api/telegram', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({}, payload, { sbUrl: sbConfig.url, sbKey: sbConfig.key }))
    });
    return res.json();
  }

  async function callMarketplaceSyncApi(payload) {
    const res = await fetch('/api/marketplace/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {})
    });
    return res.json();
  }

  const methods = {
    async checkLogin(username, password) {
      const sb = await ensureSupabase();
      const { data, error } = await sb
        .from('users')
        .select('*')
        .eq('username', String(username || '').trim())
        .eq('password', String(password || '').trim())
        .maybeSingle();

      if (error) return { success: false, message: error.message };
      if (!data) {
        await recordAuditLog(sb, username, 'Unknown', 'LOGIN_FAILED', 'Percobaan login gagal: ' + username);
        return { success: false, message: 'Username atau password salah!' };
      }

      const canGrp = data.role === 'Super Admin' || Boolean(data.can_create_group);
      await recordAuditLog(sb, `${data.nama_asli} (${data.kode_user})`, data.role, 'LOGIN_SUCCESS', 'Pengguna berhasil masuk ke sistem web.');
      return {
        success: true,
        username: data.username,
        role: data.role,
        kodeUser: data.kode_user,
        namaAsli: data.nama_asli,
        avatar: data.avatar || '',
        canCreateGroup: canGrp
      };
    },

    async updateOwnAvatar(username, avatarBase64) {
      const sb = await ensureSupabase();
      const { error } = await sb.from('users').update({ avatar: avatarBase64 || '' }).eq('username', String(username).trim());
      if (error) return { success: false, message: error.message };
      return { success: true, message: 'Foto profil berhasil diperbarui!', avatar: avatarBase64 || '' };
    },

    async updateOwnAccount(currentUsername, kodeVerifikasi, oldPassword, newUsername, newPassword) {
      const sb = await ensureSupabase();
      const kodeInput = String(kodeVerifikasi || '').trim().toUpperCase();
      const oldPass = String(oldPassword || '').trim();
      const newUname = String(newUsername || '').trim();
      const newPass = String(newPassword || '').trim();

      if (!kodeInput) return { success: false, message: 'Kode User wajib diisi sebagai kata kunci verifikasi!' };
      if (!newUname && !newPass) return { success: false, message: 'Isi Username baru atau Password baru yang ingin diganti.' };
      if (newPass && newPass.length < 4) return { success: false, message: 'Password baru minimal 4 karakter.' };

      const { data: user } = await sb.from('users').select('*').eq('username', String(currentUsername).trim()).maybeSingle();
      if (!user) return { success: false, message: 'User tidak ditemukan.' };
      if (String(user.kode_user || '').trim().toUpperCase() !== kodeInput) {
        return { success: false, message: 'Kode User tidak cocok!' };
      }
      if (String(user.password || '').trim() !== oldPass) {
        return { success: false, message: 'Password saat ini tidak sesuai!' };
      }

      const updates = {};
      if (newUname && newUname.toLowerCase() !== user.username.toLowerCase()) {
        const { data: existing } = await sb.from('users').select('username').ilike('username', newUname).maybeSingle();
        if (existing) return { success: false, message: `Username "${newUname}" sudah digunakan user lain.` };
        updates.username = newUname;
      }
      if (newPass) updates.password = newPass;

      const { error } = await sb.from('users').update(updates).eq('id', user.id);
      if (error) return { success: false, message: error.message };

      await recordAuditLog(sb, `${user.nama_asli} (${user.kode_user})`, user.role, 'UPDATE_ACCOUNT', `User mengubah akun login (verifikasi kode: ${user.kode_user}).`);
      return { success: true, message: 'Pengaturan akun berhasil diperbarui!', username: newUname || currentUsername };
    },

    async getUsersList() {
      const sb = await ensureSupabase();
      const { data } = await sb.from('users').select('username, role, kode_user, nama_asli, avatar, can_create_group').order('id');
      return (data || []).map(u => ({
        username: u.username,
        role: u.role,
        kodeUser: u.kode_user,
        namaAsli: u.nama_asli,
        avatar: u.avatar || '',
        canCreateGroup: u.role === 'Super Admin' || Boolean(u.can_create_group)
      }));
    },

    async saveUserAccount(payload, actorName, actorRole) {
      const sb = await ensureSupabase();
      const uname = String(payload.username || '').trim();
      const pass = String(payload.password || '').trim();
      const role = String(payload.role || 'User').trim();
      const kode = String(payload.kodeUser || '').trim();
      const nama = String(payload.namaAsli || '').trim();
      const canGrp = role === 'Super Admin' ? true : Boolean(payload.canCreateGroup);

      if (!uname || !nama) return { success: false, message: 'Username dan Nama Asli wajib diisi.' };

      const { data: existing } = await sb.from('users').select('*').ilike('username', uname).maybeSingle();
      if (existing) {
        const updates = { role, kode_user: kode || existing.kode_user, nama_asli: nama, can_create_group: canGrp };
        if (pass) updates.password = pass;
        const { error } = await sb.from('users').update(updates).eq('id', existing.id);
        if (error) return { success: false, message: error.message };
        await recordAuditLog(sb, actorName, actorRole, 'EDIT_USER', `Memperbarui data user: ${nama} (${uname})`);
        return { success: true, message: `Data user ${nama} berhasil diperbarui!` };
      }

      if (!pass) return { success: false, message: 'Password wajib diisi untuk user baru.' };
      const finalKode = kode || ('FA-' + String(Date.now()).slice(-3));
      const { error } = await sb.from('users').insert({
        username: uname, password: pass, role, kode_user: finalKode, nama_asli: nama, avatar: '', can_create_group: canGrp
      });
      if (error) return { success: false, message: error.message };
      await recordAuditLog(sb, actorName, actorRole, 'ADD_USER', `Menambahkan user baru: ${nama} [${finalKode}] (${role})`);
      return { success: true, message: `User baru ${nama} (${finalKode}) berhasil ditambahkan!` };
    },

    async updateSettings(settingsObj, username, role) {
      const sb = await ensureSupabase();
      const rows = Object.keys(settingsObj).map(k => ({ key: k, value: String(settingsObj[k] ?? '') }));
      const { error } = await sb.from('settings').upsert(rows, { onConflict: 'key' });
      if (error) return { success: false, message: error.message };
      await recordAuditLog(sb, username, role, 'EDIT_SETTINGS', 'Memperbarui pengaturan sistem.');
      return { success: true, message: 'Pengaturan berhasil disimpan!' };
    },

    async saveProductMaster(payload, actorName, actorRole) {
      const sb = await ensureSupabase();
      const sku = String(payload.sku || '').trim();
      const nama = String(payload.nama || sku).trim();
      if (!sku) return { success: false, message: 'Kode SKU wajib diisi.' };

      const { data: existing } = await sb.from('products').select('*').eq('sku', sku).maybeSingle();
      if (existing) {
        const updates = {
          nama,
          hpp: Number(payload.hpp) || 0,
          ukuran: String(payload.ukuran || '30ml').trim(),
          kategori: String(payload.kategori || 'Eau de Parfum').trim()
        };
        if (payload.updateStok) {
          updates.stok_gudang = Number(payload.stok) || 0;
        }
        const { error } = await sb.from('products').update(updates).eq('sku', sku);
        if (error) return { success: false, message: error.message };
        if (payload.updateStok) {
          const settings = await getSettingsMap(sb);
          if (String(settings.MP_AUTO_STOCK_PUSH) === 'true') {
            callMarketplaceSyncApi({ action: 'push_stock', skus: [sku] }).catch(() => {});
          }
        }
        await recordAuditLog(sb, actorName, actorRole, 'EDIT_PRODUK', `Update produk ${sku} (${nama})`);
        return { success: true, message: `Data produk ${nama} berhasil diperbarui!` };
      }

      const { error } = await sb.from('products').insert({
        sku, nama,
        stok_gudang: Number(payload.stok) || 0,
        hpp: Number(payload.hpp) || 0,
        ukuran: String(payload.ukuran || '30ml').trim(),
        kategori: String(payload.kategori || 'Eau de Parfum').trim()
      });
      if (error) return { success: false, message: error.message };
      await recordAuditLog(sb, actorName, actorRole, 'ADD_PRODUK', `Tambah produk baru ${sku} (${nama})`);
      return { success: true, message: `Varian parfum ${nama} (${sku}) berhasil ditambahkan!` };
    },

    async saveAgentMaster(payload, actorName, actorRole) {
      const sb = await ensureSupabase();
      const nama = String(payload.nama || '').trim();
      if (!nama) return { success: false, message: 'Nama Agen wajib diisi.' };

      const { data: existing } = await sb.from('agents').select('*').ilike('nama', nama).maybeSingle();
      if (existing) {
        const { error } = await sb.from('agents').update({
          hp: String(payload.hp || '-'), area: String(payload.area || '-'), status: String(payload.status || 'Aktif')
        }).eq('id', existing.id);
        if (error) return { success: false, message: error.message };
        await recordAuditLog(sb, actorName, actorRole, 'EDIT_AGEN', `Update agen: ${nama}`);
        return { success: true, message: `Data agen ${nama} diperbarui!` };
      }

      const kode = payload.kode || ('AGN-' + String(Date.now()).slice(-3));
      const { error } = await sb.from('agents').insert({
        kode, nama, hp: String(payload.hp || '-'), area: String(payload.area || '-'), status: String(payload.status || 'Aktif')
      });
      if (error) return { success: false, message: error.message };
      await recordAuditLog(sb, actorName, actorRole, 'ADD_AGEN', `Tambah agen baru: ${nama} (${kode})`);
      return { success: true, message: `Agen ${nama} berhasil ditambahkan!` };
    },

    async getDashboardData() {
      const sb = await ensureSupabase();
      const [settings, prodRes, agRes, saRes, txRes] = await Promise.all([
        getSettingsMap(sb),
        sb.from('products').select('*').order('sku'),
        sb.from('agents').select('*').order('id'),
        sb.from('agent_stock').select('*').order('agen'),
        sb.from('transactions').select('*').order('id', { ascending: false })
      ]);

      const wib = getWibParts();
      let totalModalAll = 0, kasBersih = 0, totalAdmin = 0;
      let mpPendingKotor = 0, mpPendingAdmin = 0, mpPendingBersih = 0;
      const mpPendingByPlatform = {};
      const adminByPlatform = {};
      let totalAdsSpent = 0, totalPengeluaranAll = 0, pengeluaranHari = 0, pengeluaranBulan = 0, pengeluaranTahun = 0;
      let omzetAll = 0, omzetTahun = 0, omzetBulan = 0, omzetHari = 0;
      let bersihAll = 0, bersihTahun = 0, bersihBulan = 0, bersihHari = 0;

      const salesBySku = {}, skuNameMap = {}, stokMap = {};
      let totalStok = 0;
      const productsList = (prodRes.data || []).map(p => {
        const qty = Number(p.stok_gudang) || 0;
        stokMap[p.sku] = qty;
        skuNameMap[p.sku] = p.nama || p.sku;
        salesBySku[p.sku] = 0;
        totalStok += qty;
        return { sku: p.sku, nama: p.nama, stokGudang: qty, hpp: Number(p.hpp) || 0, ukuran: p.ukuran || '30ml', kategori: p.kategori || 'Eau de Parfum' };
      });

      const agentsList = (agRes.data || []).map(a => ({
        id: a.id, kode: a.kode, nama: a.nama, hp: a.hp || '-', area: a.area || '-', status: a.status || 'Aktif'
      }));

      const agentStockBySku = {};
      let totalStokAgen = 0;
      const agentStockList = (saRes.data || []).map(s => {
        const sisa = Number(s.sisa) || 0;
        agentStockBySku[s.sku] = (agentStockBySku[s.sku] || 0) + sisa;
        totalStokAgen += sisa;
        return {
          id: s.id, agen: s.agen, sku: s.sku, varian: s.varian || skuNameMap[s.sku] || s.sku,
          dibawa: Number(s.dibawa) || 0, terjual: Number(s.terjual) || 0, sisa,
          updated: s.updated_at ? getWibParts(new Date(s.updated_at)).timestamp : '-'
        };
      });

      const transactions = (txRes.data || []).map(t => {
        const kotor = Number(t.kotor) || 0;
        const admin = Number(t.admin) || 0;
        const bersih = Number(t.bersih) || 0;
        const qty = Number(t.qty) || 0;
        const jenis = String(t.jenis || '');

        if (jenis.includes('Pemasukan Modal')) {
          totalModalAll += kotor;
          kasBersih += kotor;
        } else if (jenis === 'Penjualan Masuk' || jenis === 'Penjualan Agen') {
          kasBersih += bersih;
          totalAdmin += admin;
          omzetAll += kotor;
          bersihAll += bersih;
          if (t.channel && t.channel !== '-') adminByPlatform[t.channel] = (adminByPlatform[t.channel] || 0) + admin;
          if (t.tx_year === wib.year) { omzetTahun += kotor; bersihTahun += bersih; }
          if (t.tx_month === wib.month) { omzetBulan += kotor; bersihBulan += bersih; }
          if (t.tx_date === wib.day) { omzetHari += kotor; bersihHari += bersih; }
          if (t.sku && t.sku !== '-') {
            salesBySku[t.sku] = (salesBySku[t.sku] || 0) + qty;
            if (!skuNameMap[t.sku]) skuNameMap[t.sku] = t.sku;
          }
        } else if (jenis === 'Penjualan Marketplace (Pending)') {
          mpPendingKotor += kotor;
          mpPendingAdmin += admin;
          mpPendingBersih += bersih;
          const ch = (t.channel && t.channel !== '-') ? t.channel : 'Marketplace';
          if (!mpPendingByPlatform[ch]) mpPendingByPlatform[ch] = { kotor: 0, admin: 0, bersih: 0, pcs: 0 };
          mpPendingByPlatform[ch].kotor += kotor;
          mpPendingByPlatform[ch].admin += admin;
          mpPendingByPlatform[ch].bersih += bersih;
          mpPendingByPlatform[ch].pcs += qty;
          if (t.sku && t.sku !== '-') {
            salesBySku[t.sku] = (salesBySku[t.sku] || 0) + qty;
            if (!skuNameMap[t.sku]) skuNameMap[t.sku] = t.sku;
          }
        } else if (jenis === 'Biaya Ads / Iklan' || jenis === 'Pengeluaran Operasional') {
          kasBersih -= kotor;
          if (jenis === 'Biaya Ads / Iklan') totalAdsSpent += kotor;
          totalPengeluaranAll += kotor;
          if (t.tx_year === wib.year) pengeluaranTahun += kotor;
          if (t.tx_month === wib.month) pengeluaranBulan += kotor;
          if (t.tx_date === wib.day) pengeluaranHari += kotor;
        }

        return {
          id: t.id, timestamp: t.tx_timestamp, date: t.tx_date, month: t.tx_month, year: t.tx_year,
          user: t.user_label, jenis, sku: t.sku, channel: t.channel, qty, kotor, admin, bersih, ket: t.ket || ''
        };
      });

      let topSku = '', maxQty = -1;
      Object.keys(salesBySku).forEach(k => {
        if (salesBySku[k] > maxQty) { maxQty = salesBySku[k]; topSku = k; }
      });
      const bestSellerName = (topSku && maxQty > 0) ? (skuNameMap[topSku] || topSku) : '-';
      const adsBudget = Number(settings.ADS_BUDGET) || 0;

      return {
        totalModalAll, kasBersih, totalAdmin, adminByPlatform, totalStok, totalStokAgen,
        mpPendingKotor, mpPendingAdmin, mpPendingBersih, mpPendingByPlatform,
        stokMap, skuNameMap, salesBySku, agentStockBySku, productsList, agentsList, agentStockList,
        bestSellerName, omzetAll, omzetTahun, omzetBulan, omzetHari,
        bersihAll, bersihTahun, bersihBulan, bersihHari,
        pengeluaranHari, pengeluaranBulan, pengeluaranTahun, totalPengeluaranAll,
        adsBudget, adsSpent: totalAdsSpent, adsRemaining: adsBudget - totalAdsSpent,
        settings, transactions
      };
    },

    async simpanTransaksi(data) {
      const sb = await ensureSupabase();
      const settings = await getSettingsMap(sb);
      const wib = getWibParts();
      const jenisAksi = data.jenisAksi;
      const qty = Number(data.qty) || 0;
      let sku = data.sku || '-';
      let platform = data.platform || '-';
      const agentName = data.agentName || '';
      let kotor = 0, admin = 0, bersih = 0;
      let ket = data.keterangan || '';

      let skuName = sku;
      let currentGudang = 0;
      if (sku && sku !== '-') {
        const { data: prod } = await sb.from('products').select('*').eq('sku', sku).maybeSingle();
        if (prod) {
          skuName = prod.nama || sku;
          currentGudang = Number(prod.stok_gudang) || 0;
        }
      }

      const updateAgStock = async (dDibawa, dTerjual) => {
        const { data: sa } = await sb.from('agent_stock').select('*').eq('agen', agentName).eq('sku', sku).maybeSingle();
        const dibawa = (sa ? Number(sa.dibawa) : 0) + dDibawa;
        const terjual = (sa ? Number(sa.terjual) : 0) + dTerjual;
        const sisa = dibawa - terjual;
        await sb.from('agent_stock').upsert({
          agen: agentName, sku, varian: skuName, dibawa, terjual, sisa, updated_at: new Date().toISOString()
        }, { onConflict: 'agen,sku' });
      };

      if (jenisAksi === 'Penjualan Masuk') {
        const priceFallback = platform === 'Offline' ? settings[`PRICE_${sku}_Offline Store`] : undefined;
        const unitPrice = Number(settings[`PRICE_${sku}_${platform}`] ?? priceFallback ?? settings[`PRICE_${sku}_Shopee`] ?? 0);
        kotor = unitPrice * qty;
        const feeFallback = platform === 'Offline' ? settings['FEE_Offline Store'] : undefined;
        const feePct = (Number(settings[`FEE_${platform}`] ?? feeFallback) || 0) / 100;
        admin = kotor * feePct;
        bersih = kotor - admin;
        await sb.from('products').update({ stok_gudang: currentGudang - qty }).eq('sku', sku);
      } else if (jenisAksi === 'Penjualan Agen') {
        const unitPrice = Number(settings[`PRICE_${sku}_Offline`] ?? settings[`PRICE_${sku}_Offline Store`] ?? 0);
        kotor = Number(data.nominal) > 0 ? Number(data.nominal) : (unitPrice * qty);
        bersih = kotor;
        platform = 'Agen: ' + agentName;
        ket = (ket ? ket + ' | ' : '') + 'Penjualan oleh Agen ' + agentName;
        await updateAgStock(0, qty);
      } else if (jenisAksi === 'Serah Stok ke Agen') {
        platform = 'Agen: ' + agentName;
        ket = (ket ? ket + ' | ' : '') + 'Serah stok ke Agen ' + agentName;
        await sb.from('products').update({ stok_gudang: currentGudang - qty }).eq('sku', sku);
        await updateAgStock(qty, 0);
      } else if (jenisAksi === 'Retur Stok dari Agen') {
        platform = 'Agen: ' + agentName;
        ket = (ket ? ket + ' | ' : '') + 'Retur stok dari Agen ' + agentName;
        await sb.from('products').update({ stok_gudang: currentGudang + qty }).eq('sku', sku);
        await updateAgStock(-qty, 0);
      } else if (jenisAksi === 'Restock') {
        platform = '-';
        await sb.from('products').upsert({
          sku, nama: skuName, stok_gudang: currentGudang + qty
        }, { onConflict: 'sku' });
      } else {
        kotor = Number(data.nominal) || 0;
        bersih = kotor;
        sku = '-';
      }

      const txDate = (data.txDate && /^\d{4}-\d{2}-\d{2}$/.test(data.txDate)) ? data.txDate : wib.date;
      const txMonth = txDate.slice(0, 7);
      const txYear = txDate.slice(0, 4);
      const txTimestamp = (txDate === wib.date) ? wib.timestamp : `${txDate} ${wib.timestamp.slice(11)}`;

      const { error } = await sb.from('transactions').insert({
        tx_timestamp: txTimestamp, tx_date: txDate, tx_month: txMonth, tx_year: txYear,
        user_label: data.user, jenis: jenisAksi, sku, channel: platform, qty, kotor, admin, bersih, ket
      });
      if (error) return { success: false, message: error.message };

      await recordAuditLog(sb, data.user, data.role || 'User', 'EDIT_TRANSAKSI_INPUT', `[${jenisAksi}] SKU: ${sku}, Qty: ${qty}, Channel: ${platform}, Ket: ${ket}`);

      if (sku && sku !== '-' && ['Penjualan Masuk', 'Serah Stok ke Agen', 'Retur Stok dari Agen', 'Restock'].includes(jenisAksi)) {
        if (String(settings.MP_AUTO_STOCK_PUSH) === 'true') {
          callMarketplaceSyncApi({ action: 'push_stock', skus: [sku] }).catch(() => {});
        }
      }

      if (String(settings.TELEGRAM_AUTO_NOTIFY) === 'true' && settings.TELEGRAM_BOT_TOKEN && settings.TELEGRAM_CHAT_ID) {
        const msg = `<b>🔔 TRANSAKSI BARU - FATH AURA</b>\n━━━━━━━━━━━━━━━━━━\n` +
          `• <b>Jenis:</b> ${escapeTgHtml(jenisAksi)}\n` +
          `• <b>Oleh:</b> ${escapeTgHtml(data.user)}\n` +
          (sku !== '-' ? `• <b>Varian:</b> ${escapeTgHtml(skuName)} (${escapeTgHtml(sku)})\n• <b>Qty:</b> ${qty} pcs\n` : '') +
          (platform !== '-' ? `• <b>Channel:</b> ${escapeTgHtml(platform)}\n` : '') +
          (kotor > 0 ? `• <b>Nominal:</b> Rp ${Number(kotor).toLocaleString('id-ID')}\n` : '') +
          (bersih > 0 && jenisAksi === 'Penjualan Masuk' ? `• <b>Kas Bersih:</b> Rp ${Number(bersih).toLocaleString('id-ID')}\n` : '') +
          (ket ? `• <b>Ket:</b> ${escapeTgHtml(ket)}\n` : '') +
          `🕒 ${wib.timestamp}`;
        callTelegramApi({ action: 'send', text: msg }).catch(() => {});
      }

      return { success: true, message: 'Transaksi berhasil dicatat & stok/kas otomatis diperbarui!' };
    },

    async getLogs() {
      const sb = await ensureSupabase();
      const { data } = await sb.from('transactions').select('*').order('id', { ascending: false }).limit(500);
      return (data || []).map(t => ({
        id: t.id, timestamp: t.tx_timestamp, user: t.user_label, jenis: t.jenis, sku: t.sku, channel: t.channel,
        qty: Number(t.qty) || 0, kotor: Number(t.kotor) || 0, admin: Number(t.admin) || 0, bersih: Number(t.bersih) || 0, ket: t.ket || ''
      }));
    },

    // ========================================================================
    // SUPER ADMIN CRUD (EDIT & HAPUS LOG, PRODUK, AGEN, STOK AGEN, USER)
    // ========================================================================
    async updateTransactionLog(id, updates, actorName, actorRole) {
      const sb = await ensureSupabase();
      const { error } = await sb.from('transactions').update({
        jenis: updates.jenis,
        sku: updates.sku || '-',
        channel: updates.channel || '-',
        qty: Number(updates.qty) || 0,
        kotor: Number(updates.kotor) || 0,
        admin: Number(updates.admin) || 0,
        bersih: Number(updates.bersih) || 0,
        ket: updates.ket || ''
      }).eq('id', id);
      if (error) return { success: false, message: error.message };
      await recordAuditLog(sb, actorName, actorRole, 'EDIT_LOG_TRANSAKSI', `Edit Log ID #${id}: ${updates.jenis}, Ket: ${updates.ket || '-'}`);
      return { success: true, message: 'Log transaksi berhasil diperbarui!' };
    },

    async deleteTransactionLog(id, actorName, actorRole) {
      const sb = await ensureSupabase();
      const { error } = await sb.from('transactions').delete().eq('id', id);
      if (error) return { success: false, message: error.message };
      await recordAuditLog(sb, actorName, actorRole, 'DELETE_LOG_TRANSAKSI', `Hapus Log ID #${id}`);
      return { success: true, message: 'Log transaksi berhasil dihapus!' };
    },

    async importMarketplaceTransactions(rows, reduceStock, actorName, actorRole, asPending = true) {
      const sb = await ensureSupabase();
      if (!Array.isArray(rows) || rows.length === 0) {
        return { success: false, message: 'Tidak ada data transaksi yang dipilih untuk diimport.' };
      }

      const wibNow = getWibParts();
      const insertPayload = [];
      const stockDeltaBySku = {};
      const jenisTx = asPending ? 'Penjualan Marketplace (Pending)' : 'Penjualan Masuk';

      rows.forEach(r => {
        const ts = r.timestamp || wibNow.timestamp;
        const dt = String(ts).slice(0, 10) || wibNow.date;
        const mn = dt.slice(0, 7) || wibNow.month;
        const yr = dt.slice(0, 4) || wibNow.year;
        const qty = Number(r.qty) || 0;
        const sku = r.sku || '-';

        insertPayload.push({
          tx_timestamp: ts,
          tx_date: dt,
          tx_month: mn,
          tx_year: yr,
          user_label: actorName || 'Import',
          jenis: jenisTx,
          sku,
          channel: r.channel || 'Shopee',
          qty,
          kotor: Number(r.kotor) || 0,
          admin: Number(r.admin) || 0,
          bersih: Number(r.bersih) || 0,
          ket: r.ket || ''
        });

        if (reduceStock && sku && sku !== '-' && qty > 0) {
          stockDeltaBySku[sku] = (stockDeltaBySku[sku] || 0) + qty;
        }
      });

      const { error } = await sb.from('transactions').insert(insertPayload);
      if (error) return { success: false, message: error.message };

      if (reduceStock) {
        const skus = Object.keys(stockDeltaBySku);
        if (skus.length > 0) {
          const { data: prods } = await sb.from('products').select('sku, stok_gudang').in('sku', skus);
          for (const p of (prods || [])) {
            const newStok = (Number(p.stok_gudang) || 0) - (stockDeltaBySku[p.sku] || 0);
            await sb.from('products').update({ stok_gudang: newStok }).eq('sku', p.sku);
          }
          const settings = await getSettingsMap(sb);
          if (String(settings.MP_AUTO_STOCK_PUSH) === 'true') {
            callMarketplaceSyncApi({ action: 'push_stock', skus }).catch(() => {});
          }
        }
      }

      await recordAuditLog(sb, actorName, actorRole, 'IMPORT_MARKETPLACE', `Import ${insertPayload.length} transaksi dari ${rows[0].channel || 'Marketplace'} (${asPending ? 'Pending/Belum Tarik' : 'Masuk Kas'}, Potong stok: ${reduceStock ? 'Ya' : 'Tidak'})`);
      return { success: true, message: `${insertPayload.length} transaksi berhasil diimport (${asPending ? 'Potensi Marketplace - belum digabung ke Kas' : 'Masuk ke Kas Bersih'})!` };
    },

    async settleMarketplaceTransactions(txIds, actorName, actorRole) {
      const sb = await ensureSupabase();
      let query = sb.from('transactions').update({ jenis: 'Penjualan Masuk' }).eq('jenis', 'Penjualan Marketplace (Pending)');
      if (Array.isArray(txIds) && txIds.length > 0) {
        query = query.in('id', txIds);
      }
      const { error } = await query;
      if (error) return { success: false, message: error.message };
      const label = Array.isArray(txIds) && txIds.length > 0 ? `${txIds.length} transaksi` : 'Semua saldo pending marketplace';
      await recordAuditLog(sb, actorName, actorRole, 'CAIRKAN_MARKETPLACE', `Cairkan ke Kas Bersih: ${label}`);
      return { success: true, message: `${label} berhasil dicairkan ke Kas Bersih!` };
    },

    async deleteProductMaster(sku, actorName, actorRole) {
      const sb = await ensureSupabase();
      const { error } = await sb.from('products').delete().eq('sku', sku);
      if (error) return { success: false, message: error.message };
      await recordAuditLog(sb, actorName, actorRole, 'DELETE_PRODUK', `Hapus produk SKU: ${sku}`);
      return { success: true, message: `Produk ${sku} berhasil dihapus!` };
    },

    async deleteAgentMaster(id, nama, actorName, actorRole) {
      const sb = await ensureSupabase();
      const { error } = await sb.from('agents').delete().eq('id', id);
      if (error) return { success: false, message: error.message };
      await recordAuditLog(sb, actorName, actorRole, 'DELETE_AGEN', `Hapus agen: ${nama}`);
      return { success: true, message: `Agen ${nama} berhasil dihapus!` };
    },

    async updateAgentStockRow(id, updates, actorName, actorRole) {
      const sb = await ensureSupabase();
      const dibawa = Number(updates.dibawa) || 0;
      const terjual = Number(updates.terjual) || 0;
      const sisa = dibawa - terjual;
      const { error } = await sb.from('agent_stock').update({
        dibawa, terjual, sisa, updated_at: new Date().toISOString()
      }).eq('id', id);
      if (error) return { success: false, message: error.message };
      await recordAuditLog(sb, actorName, actorRole, 'EDIT_STOK_AGEN', `Edit Stok Agen ID #${id}: Dibawa=${dibawa}, Terjual=${terjual}, Sisa=${sisa}`);
      return { success: true, message: 'Stok agen berhasil diperbarui!' };
    },

    async deleteAgentStockRow(id, actorName, actorRole) {
      const sb = await ensureSupabase();
      const { error } = await sb.from('agent_stock').delete().eq('id', id);
      if (error) return { success: false, message: error.message };
      await recordAuditLog(sb, actorName, actorRole, 'DELETE_STOK_AGEN', `Hapus baris Stok Agen ID #${id}`);
      return { success: true, message: 'Data stok agen berhasil dihapus!' };
    },

    async deleteUserAccount(username, actorName, actorRole) {
      const sb = await ensureSupabase();
      const { error } = await sb.from('users').delete().eq('username', username);
      if (error) return { success: false, message: error.message };
      await recordAuditLog(sb, actorName, actorRole, 'DELETE_USER', `Hapus user: ${username}`);
      return { success: true, message: `User ${username} berhasil dihapus!` };
    },

    async sendDailyReportTelegram(targetDate) {
      await ensureSupabase();
      return callTelegramApi({ action: 'sendDailyReport', date: targetDate || '' });
    },

    async getAuditLogs() {
      const sb = await ensureSupabase();
      const { data } = await sb.from('audit_logs').select('*').order('id', { ascending: false }).limit(200);
      return (data || []).map(a => ({
        timestamp: a.timestamp, username: a.username, role: a.role, activity: a.activity, detail: a.detail
      }));
    },

    async testTelegramBot() {
      await ensureSupabase();
      return callTelegramApi({ action: 'test' });
    },

    async setTelegramWebhook() {
      await ensureSupabase();
      return callTelegramApi({ action: 'setWebhook', webhookUrl: window.location.origin + '/api/telegram' });
    },

    async enableTelegramPolling() {
      return { success: true, message: 'Di Vercel + Supabase, Bot Telegram menggunakan Webhook Instan (<1 detik). Silakan klik "Set Webhook"!' };
    },

    async getTelegramStatus() {
      await ensureSupabase();
      return callTelegramApi({ action: 'status' });
    },

    async getMarketplaceStatus() {
      const res = await fetch('/api/marketplace/sync?action=status');
      return res.json();
    },

    async getMarketplaceAuthUrl(platform) {
      const res = await fetch(`/api/marketplace/auth?platform=${encodeURIComponent(platform)}&action=url`);
      return res.json();
    },

    async disconnectMarketplace(platform) {
      const res = await fetch('/api/marketplace/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'disconnect', platform })
      });
      return res.json();
    },

    async syncMarketplaceOrders(platform, days, actor) {
      return callMarketplaceSyncApi({ action: 'sync_orders', platform, days, actor });
    },

    async pushMarketplaceStock(skus, platform) {
      return callMarketplaceSyncApi({ action: 'push_stock', skus, platform });
    },

    async discoverMarketplaceSkus(platform) {
      return callMarketplaceSyncApi({ action: 'discover_skus', platform });
    },

    async saveMarketplaceMapping(id, webSku, syncStock) {
      return callMarketplaceSyncApi({ action: 'save_mapping', id, web_sku: webSku, sync_stock: syncStock });
    },

    async askAiAssistant(prompt, history, includeFinance) {
      await ensureSupabase();
      const res = await fetch('/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          history: history || [],
          includeFinance: includeFinance !== false,
          sbUrl: sbConfig.url,
          sbKey: sbConfig.key
        })
      });
      return res.json();
    },

    async getChatInitData(currentUsername) {
      const sb = await ensureSupabase();
      const [users, grpRes] = await Promise.all([
        methods.getUsersList(),
        sb.from('chat_groups').select('*').order('created_at')
      ]);
      const groups = (grpRes.data || [])
        .filter(g => Array.isArray(g.members) && g.members.includes(currentUsername))
        .map(g => ({ id: g.group_id, name: g.group_name, members: g.members }));
      return { users, groups };
    },

    async createChatGroup(groupName, membersArr, creatorUsername) {
      const sb = await ensureSupabase();
      const { data: creator } = await sb.from('users').select('role, can_create_group').eq('username', creatorUsername).maybeSingle();
      if (!creator || (creator.role !== 'Super Admin' && !creator.can_create_group)) {
        return { success: false, message: 'Anda tidak memiliki izin dari Super Admin untuk membuat grup baru.' };
      }
      const name = String(groupName || '').trim();
      if (!name) return { success: false, message: 'Nama grup wajib diisi.' };
      const list = Array.isArray(membersArr) ? membersArr.slice() : [];
      if (!list.includes(creatorUsername)) list.push(creatorUsername);
      const gid = 'GRP-' + Date.now();
      const { error } = await sb.from('chat_groups').insert({
        group_id: gid, group_name: name, members: list, created_by: creatorUsername
      });
      if (error) return { success: false, message: error.message };
      return { success: true, groupId: gid, groupName: name, message: `Grup "${name}" berhasil dibuat!` };
    },

    async getChatMessages(roomId, requesterUsername) {
      const sb = await ensureSupabase();
      if (String(roomId).startsWith('DM_')) {
        const parts = String(roomId).slice(3).split('__');
        if (!parts.includes(requesterUsername)) return [];
      } else {
        const { data: grp } = await sb.from('chat_groups').select('members').eq('group_id', roomId).maybeSingle();
        if (!grp || !Array.isArray(grp.members) || !grp.members.includes(requesterUsername)) return [];
      }

      const { data } = await sb
        .from('chat_messages')
        .select('*')
        .eq('room_id', roomId)
        .order('id', { ascending: true })
        .limit(120);

      return (data || []).map(m => ({
        id: m.msg_id, timestamp: m.timestamp, roomId: m.room_id,
        senderUsername: m.sender_username, senderNama: m.sender_nama,
        senderKode: m.sender_kode, senderAvatar: m.sender_avatar || '',
        text: m.text || '', image: m.image || ''
      }));
    },

    async sendChatMessage(payload) {
      const sb = await ensureSupabase();
      const text = String(payload.text || '').trim();
      const img = String(payload.image || '');
      if (!text && !img) return { success: false, message: 'Pesan atau foto tidak boleh kosong.' };
      const wib = getWibParts();
      const msgId = 'MSG-' + Date.now();
      const { error } = await sb.from('chat_messages').insert({
        msg_id: msgId, timestamp: wib.timestamp, room_id: payload.roomId,
        sender_username: payload.senderUsername, sender_nama: payload.senderNama,
        sender_kode: payload.senderKode, sender_avatar: payload.senderAvatar || '',
        text, image: img
      });
      if (error) return { success: false, message: error.message };
      return { success: true };
    },

    async checkChatNotifications(username, lastSeenMap) {
      const sb = await ensureSupabase();
      if (!username) return { unreadCount: 0, unreadByRoom: {}, newestMsg: null };
      const [initData, msgRes] = await Promise.all([
        methods.getChatInitData(username),
        sb.from('chat_messages').select('*').order('id', { ascending: false }).limit(80)
      ]);
      const allowedGrp = {};
      initData.groups.forEach(g => { allowedGrp[g.id] = g.name; });
      const seen = lastSeenMap || {};
      let unreadCount = 0;
      const unreadByRoom = {};
      let newestMsg = null;

      const msgs = (msgRes.data || []).slice().reverse();
      msgs.forEach(m => {
        if (m.sender_username === username) return;
        let isAllowed = false, roomLabel = '';
        if (String(m.room_id).startsWith('DM_')) {
          const parts = String(m.room_id).slice(3).split('__');
          if (parts.includes(username)) { isAllowed = true; roomLabel = 'Chat Pribadi'; }
        } else if (allowedGrp[m.room_id]) {
          isAllowed = true; roomLabel = allowedGrp[m.room_id];
        }
        if (!isAllowed) return;
        const lastSeenId = seen[m.room_id] || '';
        if (!lastSeenId || m.msg_id > lastSeenId) {
          unreadCount++;
          unreadByRoom[m.room_id] = (unreadByRoom[m.room_id] || 0) + 1;
          newestMsg = {
            id: m.msg_id, roomId: m.room_id, roomLabel,
            senderNama: m.sender_nama || m.sender_username,
            isPrivate: String(m.room_id).startsWith('DM_')
          };
        }
      });
      return { unreadCount, unreadByRoom, newestMsg };
    }
  };

  function createRunner() {
    let okCb = null;
    let errCb = null;
    const proxy = new Proxy({}, {
      get(_, prop) {
        if (prop === 'withSuccessHandler') {
          return function (fn) { okCb = fn; return proxy; };
        }
        if (prop === 'withFailureHandler') {
          return function (fn) { errCb = fn; return proxy; };
        }
        if (typeof methods[prop] === 'function') {
          return function () {
            const args = arguments;
            return methods[prop].apply(null, args)
              .then(res => { if (typeof okCb === 'function') okCb(res); return res; })
              .catch(err => {
                if (typeof errCb === 'function') errCb(err);
                else console.error(prop, err);
                throw err;
              });
          };
        }
        return function () {};
      }
    });
    return proxy;
  }

  window.google = {
    script: {
      get run() { return createRunner(); }
    }
  };
})();
