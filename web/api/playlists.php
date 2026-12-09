<?php
/**
 * FloorTag – Playlisten am Account (Logik in lib/playlists.php, Abgleich im Browser in js/playliststore.js)
 *
 * Nur angemeldet. Nur JSON.
 * GET  api/playlists.php            → { playlists: [{ id, rev, updated, team_id, team_name }] }
 * GET  api/playlists.php?id=ID      → { id, rev, updated, team_id, data }   (404: keine)
 * POST { action: put, id, base_rev, data }   → { rev, updated }
 * POST { action: delete, id, base_rev }      → { deleted: true }
 * POST { action: team, id, team_id }         → { team_id }   eigene Playlist für ein Team freigeben (null = privat)
 *
 * Team-Playlisten anderer Mitglieder:
 * GET  ?team=1                      → { playlists: [{ von, von_rolle, id, rev, updated, team_id, team_name, name, items, can_edit }] }
 * GET  ?von=ACCOUNT&id=ID           → { von, von_rolle, id, rev, updated, team_id, team_name, can_edit, data }   (404: nicht freigegeben)
 * POST { action: team_put, von, id, base_rev, data }   → { rev, updated }   nur Trainer des Teams
 * Passt base_rev nicht: 409 { error, current } mit der aktuellen Playlist (oder null), der Browser führt zusammen.
 */

require_once __DIR__ . '/lib/auth.php';
require_once __DIR__ . '/lib/playlists.php';

const PLAYLISTS_MAX_BODY = 500000;
const PLAYLISTS_WRITES_PER_MIN = 120; // pro Account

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
    error_log('FloorTag playlists: Datenbank nicht erreichbar: ' . get_class($e) . ' ' . $e->getMessage());
    respond(503, ['error' => 'Die Playlisten am Account sind gerade nicht erreichbar.']);
}

try {
    $method = $_SERVER['REQUEST_METHOD'];
    if ($method !== 'GET' && $method !== 'POST') respond(405, ['error' => 'Nur GET und POST sind erlaubt.']);
    $user = ft_session_user($db, (string) ($_COOKIE['ft_session'] ?? ''));
    if (!$user) respond(401, ['error' => 'Bitte melde dich an.']);
    $uid = (int) $user['id'];

    if ($method === 'GET') {
        if (isset($_GET['team'])) respond(200, ['playlists' => ft_team_playlists($db, $uid)]);
        if (!isset($_GET['id'])) respond(200, ['playlists' => ft_playlists_list($db, $uid)]);
        if (!ft_playlist_id_ok($_GET['id'])) respond(400, ['error' => 'Ungültige Playlist.']);
        if (isset($_GET['von'])) {
            $von = ctype_digit((string) $_GET['von']) && strlen((string) $_GET['von']) <= 9 ? (int) $_GET['von'] : 0;
            $row = $von ? ft_team_playlist_get($db, $uid, $von, $_GET['id']) : null;
            if (!$row) respond(404, ['error' => 'Diese Playlist ist für dich nicht (mehr) freigegeben.']);
            respond(200, $row);
        }
        $row = ft_playlist_get($db, $uid, $_GET['id']);
        if (!$row) respond(404, ['error' => 'Diese Playlist gibt es an deinem Account nicht.']);
        respond(200, $row);
    }

    // Nur JSON: fremde Seiten können per Formular kein application/json schicken
    if (!str_starts_with(strtolower((string) ($_SERVER['CONTENT_TYPE'] ?? '')), 'application/json')) respond(415, ['error' => 'Nur JSON wird angenommen.']);
    $raw = file_get_contents('php://input', false, null, 0, PLAYLISTS_MAX_BODY + 1);
    if (strlen((string) $raw) > PLAYLISTS_MAX_BODY) respond(413, ['error' => 'Die Playlist ist zu groß.']);
    $in = json_decode((string) $raw); // als Objekte, damit {} nicht zu [] wird
    if (!is_object($in)) respond(400, ['error' => 'Ungültige Anfrage.']);
    $id = $in->id ?? null; $base = $in->base_rev ?? null; $action = $in->action ?? null;
    if (!ft_playlist_id_ok($id) || ($action !== 'team' && (!is_int($base) || $base < 0))) respond(400, ['error' => 'Ungültige Playlist oder Revision.']);
    if (!ft_take_budget($db, "playlists:$uid", PLAYLISTS_WRITES_PER_MIN)) respond(429, ['error' => 'Gerade wird sehr viel gespeichert. Der Abgleich versucht es gleich noch einmal.']);
    if ($action === 'team') {
        $team = $in->team_id ?? null;
        if ($team !== null && (!is_int($team) || $team <= 0)) respond(400, ['error' => 'Ungültiges Team.']);
        respond(200, ft_playlist_set_team($db, $uid, $id, $team));
    }

    $res = match ($in->action ?? null) {
        'put' => ft_playlist_put($db, $uid, $id, $base, $in->data ?? null),
        'delete' => ft_playlist_delete($db, $uid, $id, $base),
        'team_put' => is_int($in->von ?? null) && $in->von > 0 ? ft_team_playlist_put($db, $uid, $in->von, $id, $base, $in->data ?? null) : respond(400, ['error' => 'Ungültiger Besitzer.']),
        default => respond(400, ['error' => 'Unbekannte Aktion.']),
    };
    if (array_key_exists('conflict', $res)) respond(409, ['error' => 'Die Playlist am Account hat sich inzwischen geändert.', 'current' => $res['conflict']]);
    respond(200, $res);
} catch (FtPlaylistError | FtTeamError $e) {
    respond($e->status, ['error' => $e->getMessage()]);
} catch (Throwable $e) {
    error_log('FloorTag playlists: ' . get_class($e) . ' ' . $e->getMessage());
    respond(500, ['error' => 'Beim Abgleich ist etwas schiefgegangen.']);
}
