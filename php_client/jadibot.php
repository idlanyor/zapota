<?php
// jadibot.php — setiap pengguna hanya mengatur bot di nomornya sendiri; owner melihat semua sesi.
require_once __DIR__ . '/includes/auth.php';
require_once __DIR__ . '/includes/api.php';
require_login();

$phone = $_SESSION['phone'] ?? '';
$isOwner = !empty($_SESSION['is_owner']);
$e = fn($v) => htmlspecialchars((string) $v, ENT_QUOTES, 'UTF-8');
$rupiah = fn($n) => 'Rp' . number_format((int) $n, 0, ',', '.');
$tanggal = fn($iso) => (new DateTime($iso))->setTimezone(new DateTimeZone('Asia/Jakarta'))->format('d-m-Y H:i') . ' WIB';

function jadibot_me($phone) {
    return send_api_request('GET', '/api/webhook/jadibot/me', ['phoneNumber' => $phone]);
}

/** Perubahan ini membuat halaman dimuat ulang oleh polling di bawah. */
function jadibot_state($me) {
    $bot = $me['bot'] ?? null;
    return implode('|', [$bot['live'] ?? '', $bot['status'] ?? '', $bot['premiumUntil'] ?? '', $me['pairingCode'] ?? '']);
}

if (($_GET['action'] ?? '') === 'state') {
    header('Content-Type: application/json');
    $res = $phone ? jadibot_me($phone) : ['ok' => false];
    echo json_encode(['state' => empty($res['ok']) ? null : jadibot_state($res['data'])]);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $action = $_POST['action'] ?? '';
    $text = fn($key) => trim((string) ($_POST[$key] ?? ''));
    // Nomor selalu dari sesi login, tidak pernah dari formulir (kecuali owner menghentikan bot lain).
    $send = fn($path, $data = []) => send_api_request('POST', "/api/webhook/jadibot/{$path}", $data + ['phoneNumber' => $phone]);
    $res = ['ok' => false, 'error' => 'Aksi tidak dikenal.'];
    $done = 'Perubahan disimpan.';

    if ($action === 'stop_any' && $isOwner) {
        $res = $send('stop', ['phoneNumber' => $text('phone')]);
        $done = 'Bot dihentikan.';
    } elseif (!$phone) {
        $res['error'] = 'Akun ini belum punya nomor WhatsApp. Kirim .login ke bot, lalu masuk lewat tautannya.';
    } elseif ($action === 'pair') {
        $res = $send('pair');
        $done = 'Kode pairing sedang disiapkan dan akan tampil di bawah.';
    } elseif ($action === 'stop') {
        $res = $send('stop');
        unset($_SESSION['jadibot_order']);
        $done = 'Bot dihentikan dan perangkatnya dilepas.';
    } elseif ($action === 'order') {
        $before = jadibot_me($phone)['data']['bot']['premiumUntil'] ?? null;
        $res = $send('order', ['days' => (int) $text('days')]);
        if (!empty($res['ok'])) $_SESSION['jadibot_order'] = $res['data'] + ['before' => $before];
        $done = 'Scan QRIS di bawah untuk membayar.';
    } elseif ($action === 'name') {
        $res = $send('name', ['botName' => $text('botName')]);
    } elseif ($action === 'prefix') {
        $res = $send('prefix', ['prefix' => $text('prefix')]);
    } elseif ($action === 'group') {
        $settings = [];
        foreach (['antilink', 'antitoxic', 'welcome', 'left', 'autoOpen', 'autoClose'] as $key) $settings[$key] = isset($_POST[$key]);
        foreach (['autoOpenTime', 'autoCloseTime', 'welcomeMsg', 'leaveMsg'] as $key) $settings[$key] = $text($key);
        $res = $send('group', ['jid' => $text('jid'), 'settings' => $settings]);
        $done = 'Pengaturan grup disimpan.';
    } elseif ($action === 'banner_reset') {
        $res = $send('banner', ['image' => '']);
    } elseif ($action === 'banner') {
        $file = $_FILES['banner'] ?? null;
        if (!$file || $file['error'] !== UPLOAD_ERR_OK || $file['size'] > 700 * 1024) {
            $res['error'] = 'Pilih gambar dengan ukuran maksimal 700 KB.';
        } else {
            $res = $send('banner', ['image' => base64_encode(file_get_contents($file['tmp_name']))]);
        }
    } elseif ($action === 'reply_save') {
        $res = $text('reply') === ''
            ? ['ok' => false, 'error' => 'Isi balasannya dulu.']
            : $send('reply', ['keyword' => $text('keyword'), 'reply' => $text('reply')]);
    } elseif ($action === 'reply_delete') {
        $res = $send('reply', ['keyword' => $text('keyword'), 'reply' => '']);
        $done = 'Auto-reply dihapus.';
    }

    $ok = !empty($res['ok']);
    $_SESSION['jadibot_flash'] = [$ok ? 'success' : 'danger', $ok ? $done : ($res['error'] ?? 'Terjadi kesalahan.')];
    header('Location: jadibot.php' . ($action === 'group' ? '?groups=1#grup' : ''));
    exit;
}

$flash = $_SESSION['jadibot_flash'] ?? null;
unset($_SESSION['jadibot_flash']);

$meRes = $phone ? jadibot_me($phone) : null;
$me = $meRes['data'] ?? [];
$bot = $me['bot'] ?? null;
$isPremium = ($bot['tier'] ?? '') === 'premium';
$live = $bot['live'] ?? 'offline';
$code = $me['pairingCode'] ?? null;
$running = $bot && $bot['status'] === 'active';
$pairing = $bot && $bot['status'] === 'pending' && $live !== 'offline';
$statusLabel = $live === 'open' ? ['success', 'Tersambung'] : ($pairing ? ['warning', 'Menunggu pairing'] : ($running ? ['warning', 'Menyambung'] : ['secondary', 'Tidak aktif']));

// Daftar grup diambil langsung dari WhatsApp, jadi hanya saat diminta.
$groupsRes = $isPremium && isset($_GET['groups']) ? send_api_request('POST', '/api/webhook/jadibot/groups', ['phoneNumber' => $phone]) : null;

$order = $_SESSION['jadibot_order'] ?? null;
if ($order && ($order['expiresAt'] / 1000 < time() || ($bot['premiumUntil'] ?? null) !== $order['before'])) {
    unset($_SESSION['jadibot_order']);
    $order = null;
}
$sessions = $isOwner ? (send_api_request('GET', '/api/webhook/jadibot/sessions')['data'] ?? []) : [];

include __DIR__ . '/includes/header.php';
?>

<div class="content-wrapper">
  <section class="content-header">
    <div class="container-fluid"><h1>Bot WhatsApp kamu</h1></div>
  </section>

  <section class="content">
    <div class="container-fluid">
      <?php if ($flash): ?>
        <div class="alert alert-<?php echo $flash[0]; ?>" role="status"><?php echo $e($flash[1]); ?></div>
      <?php endif; ?>

      <?php if (!$phone): ?>
        <div class="alert alert-warning">Nomor WhatsApp akun ini belum terbaca. Keluar, kirim <code>.login</code> ke bot, lalu masuk lewat tautannya.</div>
      <?php elseif (empty($meRes['ok'])): ?>
        <div class="alert alert-danger">Bot utama sedang tidak bisa dihubungi. Muat ulang halaman ini sebentar lagi.</div>
      <?php else: ?>

      <div class="row">
        <div class="col-lg-5">
          <div class="card">
            <div class="card-header"><h2 class="card-title">Status</h2></div>
            <div class="card-body">
              <p class="mb-2"><span class="badge badge-<?php echo $statusLabel[0]; ?>"><?php echo $statusLabel[1]; ?></span></p>
              <p class="h4 mb-1"><?php echo $e(($bot['botName'] ?? '') ?: 'Kanata'); ?></p>
              <p class="text-muted">+<?php echo $e($phone); ?></p>
              <p>Paket <strong><?php echo $isPremium ? 'Premium' : 'Free'; ?></strong><?php if ($isPremium): ?>, sampai <?php echo $e($tanggal($bot['premiumUntil'])); ?><?php endif; ?></p>

              <?php if ($code): ?>
                <p class="mb-1">Kode pairing</p>
                <p><code class="h3"><?php echo $e(substr($code, 0, 4) . '-' . substr($code, 4)); ?></code></p>
                <ol class="pl-3">
                  <li>Buka WhatsApp di HP nomor ini</li>
                  <li>Setelan, lalu Perangkat Tertaut</li>
                  <li>Tautkan perangkat, lalu pilih tautkan dengan nomor telepon</li>
                  <li>Masukkan kode di atas dalam 3 menit</li>
                </ol>
              <?php elseif ($pairing): ?>
                <p class="text-muted">Menyiapkan kode pairing...</p>
              <?php endif; ?>

              <form method="POST"<?php if ($running || $pairing): ?> onsubmit="return confirm('Hentikan bot dan lepas perangkatnya?')"<?php endif; ?>>
                <?php echo csrf_field(); ?>
                <?php if ($running || $pairing): ?>
                  <button name="action" value="stop" class="btn btn-outline-danger">Hentikan bot</button>
                <?php else: ?>
                  <p class="small text-muted">Bot di nomor WhatsApp berisiko dibatasi atau diblokir WhatsApp, dan risikonya kamu tanggung sendiri. Jangan pakai nomor utama.</p>
                  <button name="action" value="pair" class="btn btn-primary">Hubungkan bot</button>
                <?php endif; ?>
              </form>
            </div>
          </div>
        </div>

        <div class="col-lg-7" id="paket">
          <div class="card">
            <div class="card-header"><h2 class="card-title"><?php echo $isPremium ? 'Perpanjang Premium' : 'Ambil Premium'; ?></h2></div>
            <div class="card-body">
              <?php if ($order): ?>
                <div class="d-flex flex-wrap align-items-start" style="gap: 24px;">
                  <div id="qris" data-qr="<?php echo $e($order['qris']); ?>" style="padding: 12px; background: #fff; border-radius: 8px;"></div>
                  <div style="flex: 1; min-width: 220px;">
                    <p class="mb-1">Premium <?php echo (int) $order['days']; ?> hari</p>
                    <p class="h2"><?php echo $e($rupiah($order['amount'])); ?></p>
                    <p>Bayar <strong>persis</strong> nominal ini. Angka uniknya dipakai untuk mengenali pembayaranmu.</p>
                    <p class="text-muted small">Kode <?php echo $e($order['reference']); ?>, berlaku sampai <?php echo $e($tanggal('@' . intdiv($order['expiresAt'], 1000))); ?>. Halaman ini berubah sendiri setelah pembayaran terkonfirmasi.</p>
                  </div>
                </div>
              <?php else: ?>
                <p class="small text-muted">Dengan membeli, kamu menyetujui <a href="syarat.php">syarat layanan</a>, termasuk aturan pengembalian uang.</p>
                <p>Bot bisa dipakai semua orang dan di grup, dengan nama, banner, dan <?php echo (int) $me['maxReplies']; ?> auto-reply milikmu.</p>
                <form method="POST" class="d-flex flex-wrap" style="gap: 12px;">
                  <?php echo csrf_field(); ?>
                  <input type="hidden" name="action" value="order">
                  <?php foreach ($me['plans'] as $days => $price): ?>
                    <button name="days" value="<?php echo (int) $days; ?>" class="btn <?php echo (int) $days === 30 ? 'btn-primary' : 'btn-default'; ?>"><?php echo (int) $days; ?> hari, <?php echo $e($rupiah($price)); ?></button>
                  <?php endforeach; ?>
                </form>
              <?php endif; ?>
            </div>
          </div>
        </div>
      </div>

      <?php if ($isPremium): ?>
      <div class="row">
        <div class="col-lg-5">
          <div class="card">
            <div class="card-header"><h2 class="card-title">Tampilan</h2></div>
            <div class="card-body">
              <form method="POST" class="mb-4">
                <?php echo csrf_field(); ?>
                <label for="botName">Nama bot</label>
                <div class="input-group">
                  <input id="botName" name="botName" class="form-control" maxlength="30" placeholder="Kanata" value="<?php echo $e($bot['botName'] ?? ''); ?>">
                  <div class="input-group-append"><button name="action" value="name" class="btn btn-primary">Simpan</button></div>
                </div>
                <small class="text-muted">Tampil di menu dan stiker. Kosongkan untuk nama bawaan.</small>
              </form>
              <form method="POST" class="mb-4">
                <?php echo csrf_field(); ?>
                <label for="prefix">Prefix perintah</label>
                <div class="input-group">
                  <input id="prefix" name="prefix" class="form-control" maxlength="1" placeholder="." value="<?php echo $e($bot['prefix'] ?? ''); ?>">
                  <div class="input-group-append"><button name="action" value="prefix" class="btn btn-primary">Simpan</button></div>
                </div>
                <small class="text-muted">Satu simbol di depan perintah, misalnya <strong>!</strong> untuk !menu. Kosongkan untuk bawaan.</small>
              </form>
              <form method="POST" enctype="multipart/form-data">
                <?php echo csrf_field(); ?>
                <label for="banner">Banner menu</label>
                <input id="banner" type="file" name="banner" accept="image/jpeg,image/png,image/webp" class="d-block mb-2">
                <small class="text-muted d-block mb-3">JPG, PNG, atau WebP, maksimal 700 KB. <?php echo $me['hasBanner'] ? 'Sekarang memakai bannermu.' : 'Sekarang memakai banner bawaan.'; ?></small>
                <button name="action" value="banner" class="btn btn-primary">Unggah</button>
                <?php if ($me['hasBanner']): ?><button name="action" value="banner_reset" class="btn btn-default">Pakai bawaan</button><?php endif; ?>
              </form>
            </div>
          </div>
        </div>

        <div class="col-lg-7">
          <div class="card">
            <div class="card-header"><h2 class="card-title">Auto-reply <small class="text-muted"><?php echo count($me['replies']); ?>/<?php echo (int) $me['maxReplies']; ?></small></h2></div>
            <div class="card-body">
              <?php foreach ($me['replies'] as $r): ?>
                <form method="POST" class="d-flex align-items-start mb-3" style="gap: 12px;">
                  <?php echo csrf_field(); ?>
                  <input type="hidden" name="keyword" value="<?php echo $e($r['keyword']); ?>">
                  <div style="flex: 1; min-width: 0; overflow-wrap: anywhere;"><strong><?php echo $e($r['keyword']); ?></strong><br><?php echo nl2br($e($r['reply'])); ?></div>
                  <button name="action" value="reply_delete" class="btn btn-outline-danger btn-sm" aria-label="Hapus auto-reply <?php echo $e($r['keyword']); ?>">Hapus</button>
                </form>
              <?php endforeach; ?>
              <?php if (!$me['replies']): ?><p class="text-muted">Belum ada. Coba kata kunci <strong>harga</strong> atau <strong>jam buka</strong>.</p><?php endif; ?>
              <form method="POST">
                <?php echo csrf_field(); ?>
                <label for="keyword">Kata kunci</label>
                <input id="keyword" name="keyword" class="form-control mb-3" maxlength="50" required>
                <label for="reply">Balasan</label>
                <textarea id="reply" name="reply" class="form-control mb-2" rows="3" maxlength="1000" required></textarea>
                <small class="text-muted d-block mb-3">Di chat pribadi cukup mengandung kata kuncinya. Di grup, pesannya harus persis sama.</small>
                <button name="action" value="reply_save" class="btn btn-primary">Simpan auto-reply</button>
              </form>
            </div>
          </div>
        </div>
      </div>

      <div class="card" id="grup">
        <div class="card-header"><h2 class="card-title">Pengaturan grup</h2></div>
        <div class="card-body">
          <?php if (!$groupsRes): ?>
            <p>Anti-link, anti kata kasar, sambutan, dan jam buka tutup untuk grup yang adminnya bot kamu.</p>
            <a href="jadibot.php?groups=1#grup" class="btn btn-default">Tampilkan grup</a>
          <?php elseif (empty($groupsRes['ok'])): ?>
            <p class="mb-0"><?php echo $e($groupsRes['error'] ?? 'Daftar grup tidak bisa diambil. Coba lagi sebentar lagi.'); ?></p>
          <?php elseif (!$groupsRes['data']): ?>
            <p class="mb-0">Belum ada. Masukkan bot kamu ke grup, jadikan admin, lalu muat ulang halaman ini.</p>
          <?php else: ?>
            <?php foreach ($groupsRes['data'] as $i => $g): $s = $g['settings']; ?>
              <details class="mb-3">
                <summary style="overflow-wrap: anywhere;"><strong><?php echo $e($g['name']); ?></strong></summary>
                <form method="POST" class="pt-3">
                  <?php echo csrf_field(); ?>
                  <input type="hidden" name="jid" value="<?php echo $e($g['jid']); ?>">
                  <?php foreach (['antilink' => 'Hapus pesan berisi tautan', 'antitoxic' => 'Hapus kata kasar', 'welcome' => 'Sambut anggota baru', 'left' => 'Pesan saat anggota keluar', 'autoOpen' => 'Buka grup otomatis', 'autoClose' => 'Tutup grup otomatis'] as $key => $label): ?>
                    <div class="custom-control custom-switch mb-2">
                      <input type="checkbox" class="custom-control-input" id="<?php echo $key . $i; ?>" name="<?php echo $key; ?>"<?php echo $s[$key] ? ' checked' : ''; ?>>
                      <label class="custom-control-label" for="<?php echo $key . $i; ?>"><?php echo $label; ?></label>
                    </div>
                  <?php endforeach; ?>
                  <div class="form-row mt-3">
                    <?php foreach (['autoOpenTime' => 'Jam buka (WIB)', 'autoCloseTime' => 'Jam tutup (WIB)'] as $key => $label): ?>
                      <div class="form-group col-sm-6">
                        <label for="<?php echo $key . $i; ?>"><?php echo $label; ?></label>
                        <input type="time" class="form-control" id="<?php echo $key . $i; ?>" name="<?php echo $key; ?>" value="<?php echo $e($s[$key]); ?>" required>
                      </div>
                    <?php endforeach; ?>
                  </div>
                  <?php foreach (['welcomeMsg' => 'Pesan sambutan', 'leaveMsg' => 'Pesan keluar'] as $key => $label): ?>
                    <div class="form-group">
                      <label for="<?php echo $key . $i; ?>"><?php echo $label; ?></label>
                      <textarea class="form-control" id="<?php echo $key . $i; ?>" name="<?php echo $key; ?>" rows="2" maxlength="500" required><?php echo $e($s[$key]); ?></textarea>
                    </div>
                  <?php endforeach; ?>
                  <small class="text-muted d-block mb-3">@user diganti nama anggota, @group diganti nama grup.</small>
                  <button name="action" value="group" class="btn btn-primary">Simpan</button>
                </form>
              </details>
            <?php endforeach; ?>
          <?php endif; ?>
        </div>
      </div>
      <?php endif; ?>
      <?php endif; ?>

      <?php if ($isOwner): ?>
      <div class="card">
        <div class="card-header"><h2 class="card-title">Semua bot yang berjalan</h2></div>
        <div class="card-body p-0 table-responsive">
          <table class="table mb-0">
            <thead><tr><th>Nomor</th><th>Paket</th><th>Koneksi</th><th></th></tr></thead>
            <tbody>
              <?php foreach ($sessions as $s): ?>
                <tr>
                  <td><?php echo $e($s['phoneNumber']); ?></td>
                  <td><?php echo $s['tier'] === 'premium' ? 'Premium' : 'Free'; ?></td>
                  <td><?php echo $s['status'] === 'open' ? 'Tersambung' : $e($s['status']); ?></td>
                  <td class="text-right">
                    <form method="POST" onsubmit="return confirm('Hentikan bot ini?')">
                      <?php echo csrf_field(); ?>
                      <input type="hidden" name="phone" value="<?php echo $e($s['phoneNumber']); ?>">
                      <button name="action" value="stop_any" class="btn btn-outline-danger btn-sm">Hentikan</button>
                    </form>
                  </td>
                </tr>
              <?php endforeach; ?>
              <?php if (!$sessions): ?><tr><td colspan="4" class="text-center text-muted py-4">Belum ada bot yang berjalan.</td></tr><?php endif; ?>
            </tbody>
          </table>
        </div>
      </div>
      <?php endif; ?>
    </div>
  </section>
</div>

<?php include __DIR__ . '/includes/footer.php'; ?>
<?php if (!empty($meRes['ok'])): ?>
<?php if ($order): ?><script src="https://cdn.jsdelivr.net/npm/kjua@0.9.0/dist/kjua.min.js"></script><?php endif; ?>
<script>
  (function () {
    var qris = document.getElementById('qris');
    if (qris && window.kjua) qris.appendChild(kjua({ render: 'image', size: 240, text: qris.dataset.qr, fill: '#000', back: '#fff' }));
    // Hanya memantau saat ada yang ditunggu, supaya sesi login tetap bisa berakhir.
    if (<?php echo json_encode((bool) ($order || $pairing)); ?>) {
      var shown = <?php echo json_encode(jadibot_state($me), JSON_HEX_TAG); ?>;
      setInterval(function () {
        fetch('jadibot.php?action=state').then(function (r) { return r.json(); }).then(function (d) {
          if (d.state !== null && d.state !== shown) location.replace('jadibot.php');
        }).catch(function () {});
      }, 4000);
    }
  })();
</script>
<?php endif; ?>
