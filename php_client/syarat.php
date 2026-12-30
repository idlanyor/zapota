<?php
// syarat.php — syarat layanan jadibot, halaman publik
require_once __DIR__ . '/includes/auth.php';
?>
<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Syarat layanan | Kanata</title>
  <meta name="description" content="Syarat layanan jadibot Kanata: risiko nomor, pengembalian uang, larangan, dan data yang disimpan.">
<?php include __DIR__ . '/includes/theme-head.php'; ?>
  <link rel="stylesheet" href="assets/css/landing.css?v=2">
</head>
<body class="landing">
<header class="lp-nav">
  <div class="lp-wrap">
    <a class="lp-brand" href="/"><span class="brand-mark" aria-hidden="true">K</span> Kanata</a>
    <div class="lp-nav-end"><?php include __DIR__ . '/includes/theme-toggle.php'; ?></div>
  </div>
</header>

<main class="lp-wrap lp-section lp-terms">
  <h1>Syarat layanan</h1>
  <p>Berlaku sejak 30 Desember 2026. Dengan menyambungkan nomor atau membeli Premium, kamu menyetujui syarat ini.</p>

  <h2>Risiko nomor</h2>
  <p>Bot memakai fitur Perangkat Tertaut, bukan API resmi WhatsApp. Nomor kamu bisa dibatasi atau diblokir oleh WhatsApp, dan risikonya kamu tanggung sendiri. Jangan pakai nomor utama. Sambungkan hanya nomor milikmu.</p>

  <h2>Pembayaran dan pengembalian uang</h2>
  <ul>
    <li>Premium dibayar di muka untuk masa yang kamu pilih, dan tidak diperpanjang otomatis.</li>
    <li>Uang kembali penuh kalau bot gagal tersambung dalam 24 jam setelah pembayaran.</li>
    <li>Uang tidak kembali kalau nomor dibatasi atau diblokir WhatsApp.</li>
    <li>Setelah masa Premium habis, bot kembali ke paket Free.</li>
  </ul>

  <h2>Yang dilarang</h2>
  <p>Spam, penipuan, menyebarkan konten ilegal, mengganggu orang lain, atau menyamar sebagai orang lain. Bot yang dipakai untuk itu bisa dihentikan.</p>

  <h2>Data yang disimpan</h2>
  <ul>
    <li>Nomor WhatsApp, paket, riwayat pesanan, serta nama, prefix, banner, dan auto-reply bot kamu.</li>
    <li>Kunci sesi supaya bot tetap tersambung. Kunci ini dihapus saat bot dihentikan.</li>
    <li>Selama tersambung, server kami memproses pesan di nomor itu, dan sebagian isinya bisa tercatat di log server. Beri tahu anggota grup kalau perlu.</li>
    <li>Perintah tertentu, misalnya AI dan downloader, mengirim isi perintahmu ke layanan pihak ketiga.</li>
    <li>Cadangan data disimpan sekitar 14 hari.</li>
  </ul>

  <h2>Gangguan dan bantuan</h2>
  <p>Layanan bisa terhenti karena perawatan, gangguan server, atau perubahan dari WhatsApp. Untuk bantuan, pengembalian uang, atau penghapusan data, kirim <code>.owner</code> ke bot untuk mendapat kontak pemilik.</p>
</main>

<footer class="lp-footer">
  <div class="lp-wrap"><a href="/">Kembali ke beranda</a><span>Tidak berafiliasi dengan WhatsApp atau Meta.</span></div>
</footer>
</body>
</html>
