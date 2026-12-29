<?php
// The public route serves an opaque-origin document outside the dashboard's session.
$sitePath = parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH);
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
header('Cache-Control: no-store, no-transform');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');

if (!is_string($sitePath) || !preg_match('#\A/r/([a-z0-9]+(?:-[a-z0-9]+)*)/?\z#', $sitePath, $matches) || strlen($matches[1]) > 63) {
    http_response_code(404);
    echo 'Website tidak ditemukan';
    return;
}

if ($method !== 'GET' && $method !== 'HEAD') {
    http_response_code(405);
    header('Allow: GET, HEAD');
    return;
}

$siteFile = dirname(__DIR__, 2) . '/data/generated-sites/' . $matches[1] . '.html';
if (is_link($siteFile) || !is_file($siteFile) || !is_readable($siteFile)) {
    http_response_code(404);
    echo 'Website tidak ditemukan';
    return;
}

header('Content-Type: text/html; charset=UTF-8');
header("Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
header('X-Frame-Options: DENY');
if ($method === 'GET') {
    readfile($siteFile);
}
