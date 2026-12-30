<?php
// Router for `php -S`: blocks files that must never be served, then lets the
// built-in server handle the rest (PHP pages and static assets).
$path = rawurldecode(parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/');

$blocked = [
    '#(^|/)\.#',              // dotfiles (.env, .git, ...)
    '#^/includes(/|$)#',      // libraries, not entry points
    '#^/db(/|$)#',            // local sqlite
    '#^/router\.php$#',
    '#^/serve\.sh$#',
    '#^/dev_login\.html$#',   // holds a live third-party session token
    '#\.(md|sh|sqlite|log|bak)$#i',
];
foreach ($blocked as $re) {
    if (preg_match($re, $path)) {
        http_response_code(404);
        echo 'Not found';
        return true;
    }
}

if ($path === '/') {
    $_SERVER['SCRIPT_NAME'] = '/landing.php';
    require __DIR__ . '/landing.php';
    return true;
}

if ($path === '/r' || str_starts_with($path, '/r/')) {
    require __DIR__ . '/includes/generated-site.php';
    return true;
}

return false;
