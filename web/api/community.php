<?php
/**
 * FloorTag – Community-Ebene für Tags (Logik in lib/community.php, Filter im Browser in js/community.js)
 *
 * Lesen darf jeder (wer veröffentlicht hat, steht nirgends; angemeldet zeigt „mine“ die eigene Ebene):
 * GET ?video=V                → { layers: [{ id, video_id, game_id, version, updated, tags, goals, mine }] }   vollständigste zuerst
 * GET ?spiele=1,2,3           → { games: { "1": { … beste Ebene … } } }   (höchstens 100 Spiele)
 * GET ?id=N[&version=n]       → { id, …, shown_version, versions: [{ version, created, tags, goals }], data }   (404: keine)
 * GET ?eigene=1&video=V       → { layer: { …, hidden } | null }   nur angemeldet
 * GET ?eigene=1               → { layers: [{ …, hidden }] }   alle eigenen Ebenen, nur angemeldet
 * POST (JSON):
 *   { action: publish, video, game_id, data }   → { id, version, updated, tags, goals }   nur angemeldet
 *   { action: withdraw, video }                  → { withdrawn: bool }                     nur angemeldet
 *   { action: report, id, version, reason, text, contact? }   → { reported: true }  auch ohne Anmeldung; Mail an den Betreiber
 *
 * Community-Playlisten (gefilterte Kopie einer eigenen Playlist):
 * GET ?playlisten=1             → { playlists: [{ id, name, version, updated, items, games, teams, mine }] }   neueste zuerst (höchstens 100)
 * GET ?playlist=N               → { …, data: { id, name, items } }   (404: keine)
 * GET ?eigene_playlist=PL       → { playlist: { …, hidden, data } | null }   nur angemeldet, PL = ID der eigenen Playlist
 * POST { action: publish_playlist, playlist_id, data }   → { id, version, updated, items }   nur angemeldet
 * POST { action: withdraw_playlist, playlist_id }        → { withdrawn: bool }              nur angemeldet
 * POST { action: report, kind: playlist, id, reason, text, contact? }   → { reported: true }
 */

require_once __DIR__ . '/lib/auth.php';
require_once __DIR__ . '/lib/community.php';
require_once __DIR__ . '/lib/mail.php';

const COMMUNITY_MAX_BODY = 400000;
const COMMUNITY_WRITES_PER_MIN = 20;  // pro Account
const COMMUNITY_REPORTS_PER_MIN = 10; // für alle zusammen (keine IP-Adressen)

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
    error_log('FloorTag community: Datenbank nicht erreichbar: ' . get_class($e) . ' ' . $e->getMessage());
    respond(503, ['error' => 'Die Community-Tags sind gerade nicht erreichbar.']);
}

// Mail an den Betreiber; schlägt sie fehl, bleibt die Meldung trotzdem gespeichert
function community_notify(array $r): void {
    $to = ft_db_setting('FT_REPORT_TO', 'FLOORTAG_REPORT_TO') ?: ft_db_setting('FT_MAIL_FROM', 'FLOORTAG_MAIL_FROM');
    if ($to === '') return;
    $base = ft_db_setting('FT_BASE_URL', 'FLOORTAG_BASE_URL') ?: 'https://tag.floorballdashboard.app';
    $reasons = ['person' => 'Enthält Angaben zu Personen', 'wrong' => 'Absichtlich falsch oder irreführend', 'abuse' => 'Beleidigend oder rechtswidrig', 'other' => 'Etwas anderes'];
    $text = "Neue Meldung zu einer Community-Ebene in FloorTag.\n\n"
        . "Meldung: {$r['id']}\nEbene: {$r['layer_id']}, Version {$r['version']}\nSpiel: {$r['game_id']}, Video {$r['video_id']}\n"
        . "Grund: {$reasons[$r['reason']]}\n\n{$r['text']}\n\n"
        . 'Kontakt: ' . ($r['contact'] ?? 'keine Angabe') . "\n\n"
        . "Ansehen: $base/szenen.html?spiel={$r['game_id']}&video={$r['video_id']}&community={$r['layer_id']}\n"
        . "Ausblenden: php lib/community-admin.php hide {$r['layer_id']} (im Ordner api/)\n";
    if (isset($r['playlist'])) {
        $text = "Neue Meldung zu einer Community-Playlist in FloorTag.\n\n"
            . "Meldung: p{$r['id']}\nPlaylist: {$r['playlist']} („{$r['name']}“), Version {$r['version']}\n"
            . "Grund: {$reasons[$r['reason']]}\n\n{$r['text']}\n\n"
            . 'Kontakt: ' . ($r['contact'] ?? 'keine Angabe') . "\n\n"
            . "Ansehen: $base/szenen.html?cpl={$r['playlist']}\n"
            . "Ausblenden: php lib/community-admin.php hide p{$r['playlist']} (im Ordner api/)\n";
    }
    try { ft_send_mail($to, isset($r['playlist']) ? "FloorTag: Meldung p{$r['id']} zu einer Community-Playlist" : "FloorTag: Meldung {$r['id']} zu Community-Tags", $text); }
    catch (Throwable $e) { error_log('FloorTag community: Mail zur Meldung ' . $r['id'] . ' nicht verschickt: ' . get_class($e) . ' ' . $e->getMessage()); }
}

try {
    $method = $_SERVER['REQUEST_METHOD'];
    if ($method !== 'GET' && $method !== 'POST') respond(405, ['error' => 'Nur GET und POST sind erlaubt.']);
    $user = ft_session_user($db, (string) ($_COOKIE['ft_session'] ?? ''));
    $uid = $user ? (int) $user['id'] : null;

    if ($method === 'GET') {
        if (isset($_GET['eigene'])) {
            if ($uid === null) respond(401, ['error' => 'Bitte melde dich an.']);
            if (!isset($_GET['video'])) respond(200, ['layers' => ft_community_mine_all($db, $uid)]);
            if (!ft_community_video_ok($_GET['video'] ?? null)) respond(400, ['error' => 'Ungültiges Video.']);
            respond(200, ['layer' => ft_community_mine($db, $uid, $_GET['video'])]);
        }
        if (isset($_GET['playlisten'])) respond(200, ['playlists' => ft_community_playlists($db, $uid)]);
        if (isset($_GET['playlist'])) {
            $id = ctype_digit((string) $_GET['playlist']) && strlen((string) $_GET['playlist']) <= 12 ? (int) $_GET['playlist'] : 0;
            $row = $id ? ft_community_playlist_get($db, $id, $uid) : null;
            if (!$row) respond(404, ['error' => 'Diese Community-Playlist gibt es nicht (mehr).']);
            respond(200, $row);
        }
        if (isset($_GET['eigene_playlist'])) {
            if ($uid === null) respond(401, ['error' => 'Bitte melde dich an.']);
            if (!preg_match('/^[\w-]{12}$/', (string) $_GET['eigene_playlist'])) respond(400, ['error' => 'Ungültige Playlist.']);
            respond(200, ['playlist' => ft_community_playlist_mine($db, $uid, $_GET['eigene_playlist'])]);
        }
        if (isset($_GET['spiele'])) {
            $ids = array_slice(explode(',', (string) $_GET['spiele']), 0, 100);
            if (array_filter($ids, fn($i) => !ctype_digit($i) || strlen($i) > 9)) respond(400, ['error' => 'Ungültige Spiele.']);
            respond(200, ['games' => (object) ft_community_best($db, $ids, $uid)]);
        }
        if (isset($_GET['id'])) {
            $id = ctype_digit((string) $_GET['id']) && strlen((string) $_GET['id']) <= 12 ? (int) $_GET['id'] : 0;
            $v = isset($_GET['version']) && ctype_digit((string) $_GET['version']) ? (int) $_GET['version'] : null;
            $row = $id ? ft_community_get($db, $id, $v, $uid) : null;
            if (!$row) respond(404, ['error' => 'Diese Community-Ebene gibt es nicht (mehr).']);
            respond(200, $row);
        }
        if (!ft_community_video_ok($_GET['video'] ?? null)) respond(400, ['error' => 'Ungültiges Video.']);
        respond(200, ['layers' => ft_community_list($db, $_GET['video'], $uid)]);
    }

    // Nur JSON: fremde Seiten können per Formular kein application/json schicken
    if (!str_starts_with(strtolower((string) ($_SERVER['CONTENT_TYPE'] ?? '')), 'application/json')) respond(415, ['error' => 'Nur JSON wird angenommen.']);
    $raw = file_get_contents('php://input', false, null, 0, COMMUNITY_MAX_BODY + 1);
    if (strlen((string) $raw) > COMMUNITY_MAX_BODY) respond(413, ['error' => 'Die Tag-Ebene ist zu groß.']);
    $in = json_decode((string) $raw); // als Objekte, damit {} nicht zu [] wird
    if (!is_object($in)) respond(400, ['error' => 'Ungültige Anfrage.']);
    $action = $in->action ?? null;

    if ($action === 'report') {
        if (!ft_take_budget($db, 'community-report', COMMUNITY_REPORTS_PER_MIN)) respond(429, ['error' => 'Gerade kommen sehr viele Meldungen an. Bitte versuch es in einer Minute noch einmal.']);
        $id = is_int($in->id ?? null) ? $in->id : 0;
        if (($in->kind ?? null) === 'playlist') {
            $r = ft_community_playlist_report($db, $id, (string) ($in->reason ?? ''), is_string($in->text ?? null) ? $in->text : '', is_string($in->contact ?? null) ? $in->contact : null);
            community_notify($r);
            respond(200, ['reported' => true]);
        }
        $r = ft_community_report($db, $id, is_int($in->version ?? null) ? $in->version : 0, (string) ($in->reason ?? ''),
            is_string($in->text ?? null) ? $in->text : '', is_string($in->contact ?? null) ? $in->contact : null);
        community_notify($r);
        respond(200, ['reported' => true]);
    }

    if ($uid === null) respond(401, ['error' => 'Zum Veröffentlichen musst du angemeldet sein.']);
    if ($action === 'publish_playlist' || $action === 'withdraw_playlist') {
        $pid = $in->playlist_id ?? null;
        if (!is_string($pid) || !preg_match('/^[\w-]{12}$/', $pid)) respond(400, ['error' => 'Ungültige Playlist.']);
        if (!ft_take_budget($db, "community:$uid", COMMUNITY_WRITES_PER_MIN)) respond(429, ['error' => 'Gerade wird sehr viel veröffentlicht. Bitte versuch es gleich noch einmal.']);
        respond(200, $action === 'publish_playlist' ? ft_community_playlist_publish($db, $uid, $pid, $in->data ?? null) : ['withdrawn' => ft_community_playlist_withdraw($db, $uid, $pid)]);
    }
    $video = $in->video ?? null;
    if (!ft_community_video_ok($video)) respond(400, ['error' => 'Ungültiges Video.']);
    if (!ft_take_budget($db, "community:$uid", COMMUNITY_WRITES_PER_MIN)) respond(429, ['error' => 'Gerade wird sehr viel veröffentlicht. Bitte versuch es gleich noch einmal.']);
    $res = match ($action) {
        'publish' => ft_community_publish($db, $uid, $video, is_int($in->game_id ?? null) ? $in->game_id : 0, $in->data ?? null),
        'withdraw' => ['withdrawn' => ft_community_withdraw($db, $uid, $video)],
        default => respond(400, ['error' => 'Unbekannte Aktion.']),
    };
    respond(200, $res);
} catch (FtCommunityError $e) {
    respond($e->status, ['error' => $e->getMessage()]);
} catch (Throwable $e) {
    error_log('FloorTag community: ' . get_class($e) . ' ' . $e->getMessage());
    respond(500, ['error' => 'Bei den Community-Tags ist etwas schiefgegangen.']);
}
