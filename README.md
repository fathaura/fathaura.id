# FATH AURA — Business Dashboard, Inventory, Kas & Bot Telegram

Aplikasi manajemen bisnis parfum **Fath Aura** (Keuangan/Kas, Inventory Gudang & Agen, Database Produk & HPP, Import Laporan Shopee/TikTok Shop, Chat Internal, dan Bot Telegram + Cron Laporan Harian).

## Arsitektur & Hosting
- **Frontend:** Static HTML + Tailwind CSS + Chart.js + SheetJS (`public/index.html`)
- **Database & Realtime Chat:** Supabase (`public/supabase-adapter.js`, schema di `supabase/schema.sql`)
- **Backend / Bot Telegram & Cron:** Vercel Serverless Function (`api/telegram.js`, config di `vercel.json`, jadwal cron `0 23 * * *` = **06:00 WIB**)
- **Hosting:** GitHub + Vercel (`SUPABASE_URL` & `SUPABASE_ANON_KEY` di Vercel Environment Variables)

## Struktur File Utama
- `public/index.html` — Seluruh UI web (Login persist, Dashboard + Grafik Penjualan & Filter Harian/Mingguan/Bulanan/Tahunan/All Time, Input Transaksi + Tanggal Terjual, Import Excel/CSV Shopee & TikTok Shop, Inventory & Agen, Keuangan & Database Produk/HPP, Riwayat & Audit Log dengan pagination 15 baris & Edit/Hapus Super Admin, Pengaturan Akun, Pengaturan & Bot, serta Chat Pribadi & Grup).
- `public/supabase-adapter.js` — Adapter komunikasi frontend ke Supabase (`window.google.script.run` compatibility layer) untuk transaksi, stok, agen, user, pengaturan, import marketplace, dan chat.
- `api/telegram.js` — Webhook bot Telegram (menu tombol interaktif: Laporan Keuangan, Harian, Mingguan, Bulanan, Tahunan, Cek Stok, + jam kirim WIB, Total HPP, Sisa Biaya Iklan) dan endpoint cron harian jam 06:00 WIB (mengirim laporan hari sebelumnya).
- `supabase/schema.sql` — Skema tabel Supabase (`users`, `settings`, `products`, `agents`, `agent_stock`, `transactions`, `audit_logs`, `chat_groups`, `chat_messages`).
- `vercel.json` — Konfigurasi routing & cron harian Vercel.

## Fitur yang Sudah Berjalan
1. **Autentikasi & Role:**
   - Login persist (tidak logout saat refresh), kode user (`ADM-01`, `USR-01`, dll.), foto profil, dan menu **Pengaturan Akun** (ganti username/password/foto mandiri dengan verifikasi kode user).
   - Role: **Super Admin** (akses penuh + edit/hapus log, produk, agen, user, izin buat grup chat), **Admin Inventory** (akses sama seperti User + input keluar masuk barang), **User** (view keuangan & riwayat).
2. **Dashboard & Keuangan:**
   - Filter periode: **Harian, Mingguan, Bulanan, Tahunan, All Time**.
   - Tombol sembunyikan nominal kas, **Total HPP Terjual & HPP Stok**, grafik garis penjualan (Total Nominal, Total Pcs, Offline & Agen, Marketplace, dan per Varian), serta detail potongan admin otomatis per platform.
3. **Import Laporan Marketplace (Excel / CSV):**
   - Mendukung **Shopee** (`Income.sudah dilepas...xlsx` dengan deteksi header otomatis baris ke-43 & filter baris `Sku`, serta file Pesanan `Subtotal Pesanan`).
   - Mendukung **TikTok Shop** (`Transaksi -> Untuk Dibayar / Selesai` dengan kolom `ID Pesanan/Penyesuaian`, `Subtotal setelah diskon penjual` / `Total Pendapatan`, `Estimasi jumlah penyelesaian pembayaran` / `Jumlah penyelesaian pembayaran`, serta file Pesanan `SKU Subtotal Before Discount - SKU Seller Discount`).
   - Mengikuti tanggal terjual asli dari file, menghitung kotor/admin/bersih real dari file tanpa fallback manual, dan cek duplikat berdasarkan `No. Pesanan`.
4. **Bot Telegram:**
   - Notifikasi transaksi otomatis, menu tombol tanpa perlu ketik `@bot`, laporan All Time / Harian / Mingguan / Bulanan / Tahunan, Total HPP, Sisa Biaya Iklan, dan laporan harian otomatis jam 06:00 WIB.

## Rencana Pengembangan Berikutnya (Saat Akun Developer Disetujui)
- Integrasi langsung API resmi **Shopee Open Platform** (`open.shopee.com`, Seller In-house App) dan **TikTok Shop Partner Center** (`partner.tiktokshop.com`, Custom/In-house App):
  - Penarikan order & rincian settlement/potongan admin otomatis via webhook & cron Vercel.
  - Sinkronisasi stok otomatis antar web, Shopee, dan TikTok Shop.
