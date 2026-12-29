const escapeHtml = (value) =>
    value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export const renderDocs = (routes) => {
    const rows = routes
        .map(({ method, path, public: isPublic, ownerOnly }) => {
            const access = isPublic
                ? 'Publik'
                : ownerOnly
                  ? 'Bearer token + owner'
                  : 'Bearer token';
            return `<tr><td><code>${escapeHtml(method)}</code></td><td><code>${escapeHtml(path)}</code></td><td>${access}</td></tr>`;
        })
        .join('\n');

    return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dokumentasi Webhook API Zapota</title>
<style>
    :root { color-scheme: light dark; font: 16px/1.6 system-ui, sans-serif; }
    body { margin: 0; }
    main { max-width: 68rem; margin: auto; padding: 3rem 1.25rem; }
    h1, h2 { line-height: 1.2; }
    h1 { font-size: clamp(2rem, 5vw, 3.5rem); margin: 0; }
    h2 { margin-top: 2rem; }
    nav { display: flex; flex-wrap: wrap; gap: 1rem; margin-block: 1.5rem; }
    pre { overflow: auto; padding: 1rem; border-radius: .5rem; background: color-mix(in srgb, CanvasText 8%, Canvas); }
    .table { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; text-align: left; }
    th, td { padding: .65rem .75rem; border-bottom: 1px solid color-mix(in srgb, CanvasText 20%, Canvas); }
    td code { white-space: nowrap; }
</style>
</head>
<body>
<main>
    <h1>Webhook API Zapota</h1>
    <p>Gunakan API ini untuk mengirim pesan WhatsApp dan mengelola layanan bot.</p>
    <nav aria-label="Navigasi dokumentasi">
        <a href="#autentikasi">Autentikasi</a>
        <a href="#contoh">Contoh request</a>
        <a href="#endpoint">Endpoint</a>
        <a href="/health">Health check</a>
    </nav>

    <h2 id="autentikasi">Autentikasi</h2>
    <p>Untuk endpoint yang memerlukan Bearer token, kirim header berikut.</p>
    <pre><code>Authorization: Bearer YOUR_WEBHOOK_TOKEN</code></pre>
    <p>Endpoint khusus owner juga memerlukan <code>userId</code> milik owner.
    Kirim lewat query string untuk GET atau body JSON untuk metode lainnya.</p>

    <h2 id="contoh">Kirim pesan teks</h2>
    <pre><code>curl -X POST https://zapota.irengcloud.com/api/webhook/send-text \\
  -H 'Authorization: Bearer YOUR_WEBHOOK_TOKEN' \\
  -H 'Content-Type: application/json' \\
  -d '{"to":"628123456789","text":"Halo dari Zapota"}'</code></pre>

    <h2 id="endpoint">Daftar endpoint</h2>
    <div class="table" role="region" aria-label="Daftar endpoint" tabindex="0">
        <table>
            <thead><tr><th scope="col">Metode</th><th scope="col">Path</th><th scope="col">Akses</th></tr></thead>
            <tbody>${rows}</tbody>
        </table>
    </div>
</main>
</body>
</html>`;
};
