# TODO Kanata

Urut dari yang paling penting. Kerjakan tahap 1 sampai habis sebelum promosi.
Terakhir diperbarui: 30 Desember 2026.

## 1. Wajib sebelum promosi

- [ ] **Coba beli sungguhan.** Bayar QRIS, aktif otomatis, pairing, dan stop sudah terbukti di HP. Sisanya: list menu, pakai di grup, nama, banner, dan auto-reply.
- [x] **Commit dan buka PR.**
- [ ] **Amankan kondisi setelah reboot.** Daftar pm2 yang tersimpan masih mematikan `kanata-core` dan menyalakan `aitakatta-preview` di port yang sama. Ganti port aitakatta, lalu `pm2 save`.
- [x] **Konfirmasi pesanan lewat kode.** Owner: tombol di pesan pesanan atau `.jadibot lunas <kode>`.
- [ ] **Backup data penjualan.** `.backup` belum memuat jadibot, pesanan, dan auto-reply. Backup harian seluruh `data/bot.db` dan folder banner, simpan salinannya di luar server.
- [ ] **Halaman syarat layanan.** Risiko nomor diblokir, aturan refund, larangan spam, data yang disimpan, dan kontak bantuan.

## 2. Pembayaran dan operasional

- [x] **Aktivasi otomatis.** Bot membaca pembayaran dari qris-api (`QRIS_API_KEY`). Terbukti dengan pembayaran asli.
- [ ] **Laporan penjualan untuk owner.** Pesanan masuk, lunas, pemasukan bulan ini, dan Premium yang hampir habis.
- [ ] **Pemberitahuan kalau layanan mati.** Kirim pesan ke owner saat bot, Core, atau web tidak menjawab.
- [ ] **Kosongkan disk.** Sudah terpakai 84%, sisa 8 GB.
- [ ] **Ukur kapasitas.** Catat RAM per jadibot aktif, lalu tentukan batas Premium. Sekarang Premium tidak dibatasi.

## 3. Pematangan jadibot

- [ ] **Menu jadibot bersih.** Sembunyikan kategori khusus bot utama (Owner, Panel, Cloudflare), karena pembeli melihatnya tapi tidak bisa memakainya.
- [ ] **Dua jadibot dalam satu grup.** Sekarang keduanya menjawab perintah yang sama. Pilih satu yang merespons.
- [ ] **Sesi game per bot.** Sesi disimpan per chat untuk semua bot, jadi bisa tercampur. Pisahkan memakai id bot.
- [ ] **Atur grup dari dashboard.** Antilink, sambutan, dan jadwal buka-tutup tanpa mengetik perintah.
- [ ] **Prefix sendiri untuk Premium.**
- [ ] **Login web lebih mudah.** Kode sekali pakai lewat WhatsApp, pengganti password 12 karakter dari `.integrate`.

## 4. Setelah ada pembeli

- [ ] **Paket Bisnis Rp29.000.** 50 auto-reply, daftar produk, dan prioritas bantuan. Buat kalau ada minimal 5 pembeli Premium yang memintanya.
- [ ] **Diskon 3 bulan** dan **komisi ajakan** untuk admin grup.
- [ ] **Testimoni asli** dan angka pengguna asli di landing page.

## 5. Kesehatan kode

- [ ] **Tes Core bisa jalan.** `core/test/.env.test` tidak ada, dan CI belum menjalankan tes Core.
- [ ] **Tes `zapoGroupTheme` tidak stabil.** Batas waktunya 5 ms dan kadang gagal saat server sibuk.
- [ ] **Ganti server web.** `php -S` dibuat untuk pengembangan. Pindah ke PHP-FPM sebelum pengunjung ramai.
- [ ] **Satu sumber harga.** Harga di `php_client/landing.php` masih ditulis terpisah dari `JADIBOT.PLANS`.

## Sudah selesai

- [x] Jadibot Free dan Premium, dengan QRIS bernominal unik
- [x] Nama, banner, dan 10 auto-reply untuk Premium
- [x] Landing page, dashboard per pengguna, dan favicon
- [x] Pengguna tidak bisa lagi melihat atau menghentikan bot orang lain
