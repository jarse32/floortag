<?php
/**
 * FloorTag – Sterne („Griffbereit“) am Account (Logik in lib/favorites.php)
 *
 * GET  api/favorites.php                                   → { favorites: [...] }
 * POST api/favorites.php { action: "apply", add: [...], remove: [Schlüssel] } → { favorites: [...] }
 * Nur angemeldet, POST nur mit Content-Type application/json.
 */

require_once __DIR__ . '/lib/auth.php';
require_once __DIR__ . '/lib/favorites.php';

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

function respond(int $status, array $data): never {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

try {
    $db = ft_db();
} catch (Throwable $e) {
    error_log('FloorTag favorites: Datenbank nicht erreichbar: ' . get_class($e) . ' ' . $e->getMessage());
    respond(503, ['error' => 'Die Sterne sind gerade nicht erreichbar.']);
}

try {
    $user = ft_session_user($db, (string) ($_COOKIE['ft_session'] ?? ''));
    if (!$user) respond(401, ['error' => 'Bitte melde dich an.']);
    $method = $_SERVER['REQUEST_METHOD'];
    if ($method === 'GET') respond(200, ['favorites' => ft_favs_list($db, $user['id'])]);
    if ($method !== 'POST') respond(405, ['error' => 'Nur GET und POST sind erlaubt.']);
    if (!str_starts_with(strtolower((string) ($_SERVER['CONTENT_TYPE'] ?? '')), 'application/json')) respond(415, ['error' => 'Nur JSON wird angenommen.']);
    $in = json_decode((string) file_get_contents('php://input', false, null, 0, 2000000), true);
    if (!is_array($in) || ($in['action'] ?? null) !== 'apply') respond(400, ['error' => 'Ungültige Anfrage.']);
    respond(200, ['favorites' => ft_favs_apply($db, $user['id'], is_array($in['add'] ?? null) ? $in['add'] : [], is_array($in['remove'] ?? null) ? $in['remove'] : [])]);
} catch (FtFavError $e) {
    respond($e->status, ['error' => $e->getMessage()]);
} catch (Throwable $e) {
    error_log('FloorTag favorites: ' . get_class($e) . ' ' . $e->getMessage());
    respond(500, ['error' => 'Da ist etwas schiefgegangen. Versuch es später noch einmal.']);
}
