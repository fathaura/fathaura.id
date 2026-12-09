# Fath Aura Management System (Vercel + Supabase)

Versi migrasi penuh dari Google Apps Script ke **Vercel + Supabase (PostgreSQL + Realtime + Serverless Telegram Webhook)** tanpa menghilangkan fitur maupun tampilan.

## Struktur Folder
- `public/index.html` — Tampilan Web App (sama persis, responsif Desktop & HP)
- `public/supabase-adapter.js` — Penghubung frontend ke Supabase Database, Realtime Chat, dan `/api/telegram`
- `api/telegram.js` — Serverless Webhook Bot Telegram (respon instan < 1 detik)
- `api/config.js` — Endpoint konfigurasi environment variables Supabase
- `supabase/schema.sql` — Script SQL untuk membuat seluruh tabel di Supabase
- `vercel.json` & `package.json` — Konfigurasi deploy Vercel

---

## Langkah Deploy (Gratis 100%)

### 1. Siapkan Database di Supabase
1. Buka [supabase.com](https://supabase.com) -> **New Project** (Gratis).
2. Masuk ke menu **SQL Editor** -> **New query**.
3. Copy-paste seluruh isi file `supabase/schema.sql` lalu klik **Run**.
4. Masuk ke **Project Settings -> API**, lalu catat:
   - **Project URL** (`SUPABASE_URL`)
   - **anon public key** (`SUPABASE_ANON_KEY`)

### 2. Deploy ke Vercel
1. Upload folder `fath-aura-supabase` ke GitHub (atau deploy langsung via Vercel CLI `npx vercel`).
2. Di dashboard **Vercel -> Project Settings -> Environment Variables**, tambahkan:
   - `SUPABASE_URL` = *(Project URL Supabase Anda)*
   - `SUPABASE_ANON_KEY` = *(anon public key Supabase Anda)*
3. Klik **Deploy** (atau **Redeploy** setelah menambah Environment Variables).

### 3. Login & Aktifkan Bot Telegram
1. Buka URL Vercel Anda (contoh: `https://fath-aura.vercel.app`).
2. Login dengan akun default:
   - **Username**: `admin`
   - **Password**: `admin123`
   - **Kode User**: `FA-001` *(segera ganti di menu Pengaturan Akun)*.
3. Masuk ke menu **Pengaturan & Bot**, isi **Bot Token** & **Chat ID**, klik **Simpan Semua Pengaturan**, lalu klik **Set Webhook**. Bot Telegram langsung aktif dengan respon instan!
