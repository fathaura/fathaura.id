-- ============================================================================
-- SEED DATA TRANSAKSI & STOK AWAL FATH AURA
-- Jalankan di Supabase -> SQL Editor -> New query -> Run (Run without RLS)
-- ============================================================================

-- 1. Masukkan 3 Varian Produk Parfum & Stok Awal
INSERT INTO products (sku, nama, stok_gudang, hpp, ukuran, kategori) VALUES
  ('FA-SVG', 'Savage', 992, 0, '30ml', 'Eau de Parfum'),
  ('FA-BLE', 'Black Essence', 768, 0, '30ml', 'Eau de Parfum'),
  ('FA-OCB', 'Ocean Blue', 980, 0, '30ml', 'Eau de Parfum')
ON CONFLICT (sku) DO UPDATE SET
  stok_gudang = EXCLUDED.stok_gudang;

-- 2. Masukkan 25 Riwayat Transaksi Awal
INSERT INTO transactions (tx_timestamp, tx_date, tx_month, tx_year, user_label, jenis, sku, channel, qty, kotor, admin, bersih, ket) VALUES
  ('2026-11-18 20:26:49', '2026-11-18', '2026-11', '2026', 'IMAM', 'Pemasukan Modal', '-', '-', 0, 13000000, 0, 13000000, 'MAS SYAKUR'),
  ('2026-11-18 20:29:24', '2026-11-18', '2026-11', '2026', 'IMAM', 'Pemasukan Modal', '-', '-', 0, 15000000, 0, 15000000, 'IMAM'),
  ('2026-11-18 20:40:33', '2026-11-18', '2026-11', '2026', 'IMAM', 'Pemasukan Modal', '-', '-', 0, 16000000, 0, 16000000, 'MAS FALAH'),
  ('2026-11-18 20:40:46', '2026-11-18', '2026-11', '2026', 'IMAM', 'Pemasukan Modal', '-', '-', 0, 5000000, 0, 5000000, 'SALIM'),
  ('2026-11-18 20:41:09', '2026-11-18', '2026-11', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 650000, 0, 650000, 'PERJALANAN KE JEMBER'),
  ('2026-11-18 20:42:01', '2026-11-18', '2026-11', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 70000, 0, 70000, 'PEMBUKAAN BUKU TABUNGAN BCA'),
  ('2026-11-18 20:42:47', '2026-11-18', '2026-11', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 28000, 0, 28000, 'ADMIN 2 BULAN BCA'),
  ('2026-11-18 20:44:07', '2026-11-18', '2026-11', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 50000, 0, 50000, 'ONGKIR SAMPLE'),
  ('2026-11-18 20:44:47', '2026-11-18', '2026-11', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 40000, 0, 40000, 'SAMPEL 6 PARFUM'),
  ('2026-11-18 20:45:04', '2026-11-18', '2026-11', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 49500, 0, 49500, 'Print MOU dan 4 materai'),
  ('2026-11-18 20:45:24', '2026-11-18', '2026-11', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 18300000, 0, 18300000, 'DP AWAL PRODUK'),
  ('2026-11-18 20:46:25', '2026-11-18', '2026-11', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 56000, 0, 56000, 'ADMIN BULANAN 4 BULAN'),
  ('2026-11-18 20:46:44', '2026-11-18', '2026-11', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 9750000, 0, 9750000, 'TAMBAHAN DP KE 2'),
  ('2026-11-18 20:47:10', '2026-11-18', '2026-11', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 4950000, 0, 4950000, 'TAMBAHAN DP KE 3'),
  ('2026-11-24 17:39:46', '2026-11-24', '2026-11', '2026', 'IMAM', 'Pemasukan Modal', '-', '-', 0, 15000000, 0, 15000000, 'MAS ZAKI'),
  ('2026-12-01 15:35:57', '2026-12-01', '2026-12', '2026', 'IMAM', 'Pemasukan Modal', '-', '-', 0, 2000000, 0, 2000000, 'TAMBAHAN MAS SYAKUR'),
  ('2026-12-01 15:36:27', '2026-12-01', '2026-12', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 24526000, 0, 24526000, 'PELUNASAN PRODUK'),
  ('2026-12-01 15:36:52', '2026-12-01', '2026-12', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 300000, 0, 300000, 'DP TRANSPORT PRODUK'),
  ('2026-12-01 19:03:32', '2026-12-01', '2026-12', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 200000, 0, 200000, 'UANG LEMBUR'),
  ('2026-12-07 21:15:33', '2026-12-07', '2026-12', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 76000, 0, 76000, 'FOLLOWERS IG'),
  ('2026-12-07 21:15:54', '2026-12-07', '2026-12', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 250000, 0, 250000, 'PELUNASAN ONGKIR'),
  ('2026-12-07 23:59:23', '2026-12-07', '2026-12', '2026', 'IMAM', 'Pengeluaran Operasional', '-', '-', 0, 1000000, 0, 1000000, 'RETUR MAS FALAH'),
  ('2026-12-08 00:01:38', '2026-12-08', '2026-12', '2026', 'IMAM', 'Restock', 'FA-SVG', '-', 992, 0, 0, 0, 'STOCK AWAL'),
  ('2026-12-08 00:02:02', '2026-12-08', '2026-12', '2026', 'IMAM', 'Restock', 'FA-BLE', '-', 768, 0, 0, 0, 'STOCK AWAL'),
  ('2026-12-08 00:03:16', '2026-12-08', '2026-12', '2026', 'IMAM', 'Restock', 'FA-OCB', '-', 980, 0, 0, 0, 'STOCK AWAL');
