<?php
// login.php
require_once __DIR__ . '/includes/auth.php';

if (check_auth()) {
    header("Location: index.php");
    exit;
}

$error = '';
if (isset($_GET['expired'])) {
    $error = "Sesi berakhir setelah 30 menit tidak aktif. Silakan masuk kembali.";
}
// Membuka tautan hanya menampilkan akunnya; masuk terjadi setelah tombol ditekan,
// supaya pratinjau tautan tidak menghanguskannya.
$token = (string) ($_POST['token'] ?? $_GET['token'] ?? '');
$linkUser = null;
if ($token !== '') {
    header('Referrer-Policy: no-referrer');
    $consume = $_SERVER['REQUEST_METHOD'] === 'POST';
    if ($consume) verify_csrf_or_abort();
    $link = read_login_link($token, $consume);
    if (empty($link['ok'])) {
        $error = ($link['http_code'] ?? 0) === 401
            ? 'Tautan masuk sudah dipakai atau kedaluwarsa. Kirim <code>.login</code> ke bot untuk tautan baru.'
            : 'Layanan login sedang bermasalah. Silakan coba kembali beberapa saat lagi.';
    } elseif ($consume) {
        start_user_session($link['data']);
        header('Location: index.php');
        exit;
    } else {
        $linkUser = $link['data'];
    }
} elseif ($_SERVER['REQUEST_METHOD'] === 'POST') {
    verify_csrf_or_abort();
    $username = $_POST['username'] ?? '';
    $password = $_POST['password'] ?? '';

    $rateStatus = login_rate_status($username);
    if (!$rateStatus['allowed']) {
        http_response_code(429);
        $minutes = max(1, (int) ceil($rateStatus['retry_after'] / 60));
        $error = "Terlalu banyak percobaan. Coba lagi dalam {$minutes} menit.";
    } else {
      $loginResult = login($username, $password);
      if ($loginResult['ok']) {
        clear_login_failures($username);
        header("Location: index.php");
        exit;
      } elseif (($loginResult['http_code'] ?? 0) >= 500) {
        $error = "Layanan login sedang bermasalah. Silakan coba kembali beberapa saat lagi.";
      } else {
        record_login_failure($username);
        $error = "Nomor WA atau password salah! Pastikan kamu sudah mengatur password melalui bot dengan perintah <code>.integrate</code>";
      }
    }
}
?>
<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Kanata | Masuk</title>
<?php include __DIR__ . '/includes/theme-head.php'; ?>
</head>
<body class="hold-transition login-page kanata-login-page">
<main class="login-shell">
  <section class="login-story" aria-label="Kanata">
    <div class="brand-lockup"><span class="brand-mark" aria-hidden="true">K</span><span>Kanata</span></div>
    <div class="story-copy">
      <div class="login-accent-bar"></div>
      <h1>Uangmu punya <em>ritme.</em></h1>
      <p>Catat dari WhatsApp, baca polanya di sini. Satu ruang tenang untuk keputusan finansial yang lebih jernih.</p>
    </div>
    <div class="story-foot">Kanata · didukung IrengCloud</div>
  </section>

  <section class="login-panel">
    <div class="login-box">
      <div class="login-topbar"><?php include __DIR__ . '/includes/theme-toggle.php'; ?></div>
      <div class="login-heading">
        <span class="login-index">Masuk</span>
        <h2>Selamat datang kembali.</h2>
        <p>Masuk dengan nomor WhatsApp yang sudah terhubung ke bot.</p>
      </div>
      <div class="card login-card">
        <div class="card-body login-card-body">

      <?php if ($error): ?>
          <div class="alert alert-danger"><?php echo $error; ?></div>
      <?php endif; ?>

      <?php if ($linkUser): ?>
      <form method="post" action="login.php" class="login-form">
        <?php echo csrf_field(); ?>
        <input type="hidden" name="token" value="<?php echo htmlspecialchars($token, ENT_QUOTES, 'UTF-8'); ?>">
        <p>Masuk sebagai <strong><?php echo htmlspecialchars($linkUser['username'], ENT_QUOTES, 'UTF-8'); ?></strong><?php if (!empty($linkUser['phone'])): ?> (+<?php echo htmlspecialchars($linkUser['phone'], ENT_QUOTES, 'UTF-8'); ?>)<?php endif; ?>. Kalau ini bukan akunmu, tutup halaman ini.</p>
        <button type="submit" class="btn btn-primary btn-block login-submit">Masuk <i class="fas fa-arrow-right" aria-hidden="true"></i></button>
      </form>
      <?php else: ?>
      <form method="post" class="login-form">
        <?php echo csrf_field(); ?>
        <label for="username">Nomor WhatsApp atau LID</label>
        <div class="input-group mb-4">
          <input id="username" type="text" name="username" class="form-control" placeholder="628••••••••••" autocomplete="username" inputmode="numeric" required autofocus>
          <div class="input-group-append">
            <div class="input-group-text">
              <span class="fab fa-whatsapp" aria-hidden="true"></span>
            </div>
          </div>
        </div>
        <label for="password">Password</label>
        <div class="input-group mb-4">
          <input id="password" type="password" name="password" class="form-control" placeholder="Masukkan password" autocomplete="current-password" required>
          <div class="input-group-append">
            <div class="input-group-text">
              <span class="fas fa-lock" aria-hidden="true"></span>
            </div>
          </div>
        </div>
        <button type="submit" class="btn btn-primary btn-block login-submit">Masuk <i class="fas fa-arrow-right" aria-hidden="true"></i></button>
      </form>

      <div class="login-help">
          <span><i class="fab fa-whatsapp" aria-hidden="true"></i></span>
          <div><strong>Masuk tanpa password</strong><br>Kirim <code>.login</code> ke chat pribadi bot, lalu buka tautannya.</div>
      </div>
      <?php endif; ?>
        </div>
      </div>
      <p class="login-meta">Sesi aman <span>·</span> Kanata</p>
    </div>
  </section>
</main>
</body>
</html>
