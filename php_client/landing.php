<?php
// landing.php — halaman publik di "/"
require_once __DIR__ . '/includes/auth.php';

$botNumber = preg_replace('/\D/', '', (string) getenv('BOT_PHONE_NUMBER'));
$startUrl = $botNumber ? "https://wa.me/{$botNumber}?text=" . rawurlencode('.jadibot') : 'login.php';

// Hanya perintah yang bisa dipakai di jadibot (lihat MAIN_ONLY_CATEGORIES di src/pipeline/guards.js).
$manifest = json_decode((string) @file_get_contents(__DIR__ . '/../src/commands/manifest.json'), true) ?: [];
$mainOnly = ['Owner', 'Cloudflare', 'Panel', 'Blog', 'Hidden', 'Jadibot'];
$commandCount = count(array_filter($manifest, fn($c) => !in_array($c['category'], $mainOnly, true)));
$commandLabel = $commandCount >= 10 ? (intdiv($commandCount, 10) * 10) . '+ perintah' : 'Ratusan perintah';

$features = [
    ['fa-download', 'Downloader', 'Ambil video dan lagu dari link, langsung di chat.'],
    ['fa-note-sticky', 'Stiker', 'Foto jadi stiker, brat, meme, dan kutipan chat.'],
    ['fa-shield-halved', 'Jaga grup', 'Antilink, antitoxic, sambutan anggota, dan jadwal buka-tutup.'],
    ['fa-comments', 'Auto-reply', 'Jawab pertanyaan yang sama berulang kali, tanpa kamu ketik.'],
    ['fa-gamepad', 'Game', 'Werewolf dan permainan lain supaya grup tetap ramai.'],
    ['fa-pen-nib', 'Nama sendiri', 'Bot tampil dengan nama dan banner pilihanmu.'],
];
// Harga dibaca dari berkas yang sama dengan bot.
$prices = array_map(fn($n) => 'Rp' . number_format($n, 0, ',', '.'), json_decode(file_get_contents(__DIR__ . '/../src/config/jadibotPlans.json'), true));
$plans = [
    ['Free', 'Rp0', 'selamanya', ['Merespons kamu sendiri', 'Di chat pribadi', 'Mati otomatis setelah 7 hari tidak dipakai'], $startUrl, 'Mulai gratis', false],
    ['Premium', $prices[30], '30 hari', ['Dipakai semua orang, juga di grup', 'Manajemen grup lengkap', 'Nama dan banner sendiri', '10 auto-reply', 'Tidak kena batas slot Free'], 'jadibot.php#paket', 'Pilih Premium', true],
    ['Coba Premium', $prices[7], '7 hari', ['Semua fitur Premium', 'Cocok untuk acara atau uji coba', 'Bisa diperpanjang kapan saja'], 'jadibot.php#paket', 'Coba 7 hari', false],
];
$faqs = [
    ['Apa HP harus terus menyala?', 'Tidak. Bot berjalan di server kami. Tapi buka WhatsApp di HP secara berkala, karena WhatsApp melepas perangkat tertaut kalau HP utama lama tidak aktif.'],
    ['Apakah nomor saya bisa diblokir?', 'Bisa. Bot memakai fitur Perangkat Tertaut, bukan API resmi WhatsApp, jadi selalu ada risiko nomor dibatasi atau diblokir, dan risikonya kamu tanggung sendiri. Jangan pakai nomor utama dan jangan dipakai untuk spam.'],
    ['Bagaimana cara bayarnya?', 'Lewat QRIS dari dashboard atau dari chat bot. Bayar persis sesuai nominal yang tampil. Premium aktif setelah pembayaran terkonfirmasi.'],
    ['Bagaimana kalau masa Premium habis?', 'Bot kembali ke paket Free. Nama, banner, dan auto-reply tetap tersimpan dan aktif lagi saat kamu memperpanjang.'],
    ['Cara berhentinya?', 'Kirim .stopjadibot ke bot, tekan Hentikan di dashboard, atau lepas perangkat dari menu Perangkat Tertaut.'],
];
$e = fn($v) => htmlspecialchars((string) $v, ENT_QUOTES, 'UTF-8');
?>
<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Kanata | Jadikan nomor WhatsApp kamu bot</title>
  <meta name="description" content="Jadikan nomor WhatsApp kamu bot untuk grup, stiker, downloader, dan auto-reply. Mulai gratis, tanpa coding.">
<?php include __DIR__ . '/includes/theme-head.php'; ?>
  <link rel="stylesheet" href="assets/css/landing.css?v=2">
</head>
<body class="landing">
<header class="lp-nav">
  <div class="lp-wrap">
    <a class="lp-brand" href="/"><span class="brand-mark" aria-hidden="true">K</span> Kanata</a>
    <nav aria-label="Utama"><a href="#fitur">Fitur</a><a href="#harga">Harga</a><a href="#tanya">Tanya jawab</a></nav>
    <div class="lp-nav-end">
      <?php include __DIR__ . '/includes/theme-toggle.php'; ?>
      <a class="lp-btn lp-btn-line" href="<?php echo check_auth() ? 'jadibot.php' : 'login.php'; ?>"><?php echo check_auth() ? 'Dashboard' : 'Masuk'; ?></a>
    </div>
  </div>
</header>

<main>
  <section class="lp-hero lp-wrap">
    <div>
      <h1>Nomor WhatsApp kamu, <em>jadi bot.</em></h1>
      <p class="lp-lead">Jaga grup, bikin stiker, unduh video, dan jawab chat otomatis. Cukup masukkan satu kode, tanpa coding dan tanpa sewa server.</p>
      <div class="lp-actions">
        <a class="lp-btn lp-btn-main" href="<?php echo $e($startUrl); ?>">Mulai gratis</a>
        <a class="lp-btn lp-btn-line" href="#harga">Lihat harga</a>
      </div>
      <p class="lp-note"><?php echo $e($commandLabel); ?>. Premium mulai <?php echo $e($prices[7]); ?>.</p>
    </div>
    <div class="lp-phone" role="img" aria-label="Contoh chat: pelanggan bertanya harga, bot Toko Budi menjawab otomatis">
      <div class="lp-phone-top"><span class="brand-mark">T</span><div><strong>Toko Budi</strong><small>contoh bot Premium</small></div></div>
      <div class="lp-chat">
        <p class="them">Kak, harga kaosnya berapa?</p>
        <p class="me">Kaos polos mulai Rp45.000. Ketik <b>ukuran</b> untuk lihat ukuran yang tersedia.</p>
        <p class="them">ukuran</p>
        <p class="me">S, M, L, dan XL siap kirim hari ini.</p>
        <p class="them">.menu</p>
        <p class="me"><b>✦ TOKO BUDI</b><br>› .menu sticker<br>› .menu downloader<br>› .menu group</p>
      </div>
    </div>
  </section>

  <section class="lp-band" id="fitur">
    <div class="lp-wrap">
      <h2>Satu nomor, banyak pekerjaan</h2>
      <ul class="lp-features">
        <?php foreach ($features as [$icon, $title, $text]): ?>
          <li><i class="fas <?php echo $icon; ?>" aria-hidden="true"></i><h3><?php echo $e($title); ?></h3><p><?php echo $e($text); ?></p></li>
        <?php endforeach; ?>
      </ul>
    </div>
  </section>

  <section class="lp-wrap lp-section">
    <h2>Aktif dalam tiga langkah</h2>
    <ol class="lp-steps">
      <li><h3>Minta kode</h3><p>Kirim <code>.jadibot</code> ke bot Kanata dari nomor yang mau dijadikan bot, lalu pilih Sambungkan bot.</p></li>
      <li><h3>Tautkan</h3><p>Buka WhatsApp, pilih Perangkat Tertaut, lalu masukkan kode pairing.</p></li>
      <li><h3>Pakai</h3><p>Ketik <code>.menu</code>. Atur nama, banner, dan auto-reply dari chat atau dashboard.</p></li>
    </ol>
  </section>

  <section class="lp-wrap lp-section" id="harga">
    <h2>Harga yang gampang dihitung</h2>
    <div class="lp-plans">
      <?php foreach ($plans as [$name, $price, $period, $items, $url, $cta, $main]): ?>
        <article class="lp-plan<?php echo $main ? ' is-main' : ''; ?>">
          <h3><?php echo $e($name); ?></h3>
          <p class="lp-price"><strong><?php echo $e($price); ?></strong> <span><?php echo $e($period); ?></span></p>
          <ul><?php foreach ($items as $item): ?><li><i class="fas fa-check" aria-hidden="true"></i><?php echo $e($item); ?></li><?php endforeach; ?></ul>
          <a class="lp-btn <?php echo $main ? 'lp-btn-main' : 'lp-btn-line'; ?>" href="<?php echo $e($url); ?>"><?php echo $e($cta); ?></a>
        </article>
      <?php endforeach; ?>
    </div>
    <p class="lp-note">Masuk ke dashboard tanpa password: kirim <code>.login</code> ke bot, lalu buka tautannya.</p>
  </section>

  <section class="lp-wrap lp-section lp-faq" id="tanya">
    <h2>Tanya jawab</h2>
    <div>
      <?php foreach ($faqs as [$q, $a]): ?>
        <details><summary><?php echo $e($q); ?></summary><p><?php echo $e($a); ?></p></details>
      <?php endforeach; ?>
    </div>
  </section>
</main>

<footer class="lp-footer">
  <div class="lp-wrap"><span>Kanata oleh IrengCloud</span><a href="syarat.php">Syarat layanan</a><span>Tidak berafiliasi dengan WhatsApp atau Meta.</span></div>
</footer>
</body>
</html>
