<?php
/**
 * FloorTag – veröffentlichte Syncs (gemeinsamer Sync pro Video, Zwischenlösung bis Etappe 4)
 *
 * GET  api/sync.php?video=ID              neueste Version   → { game_id, video_id, version, latest, updated, sync }
 * GET  api/sync.php?video=ID&v=3          bestimmte Version
 * GET  api/sync.php?video=ID&versions=1   Liste der Versionen
 * GET  api/sync.php?index=1               alle veröffentlichten Syncs kurz (für die Übersicht)
 * GET  api/sync.php?video=ID&proposals=1  offene Änderungsvorschläge
 * POST api/sync.php                       { game_id, video_id, sync, token? } → { version, updated, token? }
 *      ohne Schlüssel bei bestehendem Sync: Ergänzungen werden sofort neue Version, Änderungen an schon
 *      Gesetztem werden ein Vorschlag → { version, added, changes, proposal, unchanged }
 * POST api/sync.php                       { action: accept|reject, video_id, proposal_id, token? } (nur mit Bearbeitungsrecht)
 * POST api/sync.php                       { action: access, video_id, token? } → { can_edit, can_assign, logged_in, owner?, teams? }
 * POST api/sync.php                       { action: assign, video_id, to: 'me'|'none'|<Team-ID>, token? } → wie access
 *
 * Bearbeitungsrecht: Bearbeitungsschlüssel oder Anmeldung als Account bzw. Mitglied des Teams, dem der Sync
 * zugeordnet ist (lib/access.php). Die Anmeldung zählt nur bei Content-Type application/json (Schutz vor
 * fremden Formularen). Wer beim ersten Veröffentlichen angemeldet ist, bekommt den Sync zugeordnet.
 *
 * - Gespeichert wird nur die Sync-Ebene (Drittelgrenzen, Positionen der Saisonmanager-Ereignisse,
 *   freie Anker, „nicht im Video“, Längen). Keine Tags, keine Namen, keine IP-Adressen.
 * - Beim ersten Veröffentlichen entsteht ein Bearbeitungsschlüssel; gespeichert wird nur sein SHA-256-Hash.
 * - Jede Version bleibt erhalten (bis SYNC_MAX_VERSIONS), damit sich Fehler zurückdrehen lassen.
 * - Schutz: Spiel muss im Saisonmanager existieren, Größengrenze, Schreibbudget pro Minute, kein CORS.
 * - Speicher: Datenbank (lib/syncs.php, seit 08.12.2026; vorher Dateien unter api/data/syncs/).
 *   Schreibvorgänge laufen in einer Transaktion mit gesperrter Zeile des Videos.
 */

require_once __DIR__ . '/lib/access.php';
require_once __DIR__ . '/lib/auth.php';

const MAX_BODY = 200000;
const WRITE_BUDGET_PER_MIN = 20;
const MAX_PROPOSALS = 20;
const UPSTREAM_TIMEOUT = 8;

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

// Fehler als Ausnahme, damit eine offene Transaktion sauber zurückgerollt wird
final class ApiError extends Exception {
    public function __construct(public int $status, string $message) { parent::__construct($message); }
}
function fail(int $status, string $message): never { throw new ApiError($status, $message); }
function respond(int $status, array|object $data): never {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function video_ok(string $v): bool { return (bool) preg_match('/^[\w-]{11}$/', $v); }
function num($v, float $min, float $max): ?float {
    return (is_int($v) || is_float($v)) && $v >= $min && $v <= $max ? round((float) $v, 1) : null;
}

// Nur bekannte Felder der Sync-Datei übernehmen
function sanitize_sync(array $s, int $gameId, string $video): array {
    $periods = [];
    foreach ((array) ($s['periods'] ?? []) as $p => $b) {
        if (!in_array((string) $p, ['1', '2', '3', '4', '5'], true) || !is_array($b)) continue;
        $start = num($b['start'] ?? null, 0, 86400); $end = num($b['end'] ?? null, 0, 86400);
        if ($start === null && $end === null) continue;
        $periods[(string) $p] = ['start' => $start, 'end' => $end];
    }
    $events = [];
    foreach ((array) ($s['events'] ?? []) as $e) {
        if (!is_array($e) || !is_int($e['event_id'] ?? null)) continue;
        $v = num($e['video_sec'] ?? null, 0, 86400);
        if ($v === null) continue;
        $events[] = ['event_id' => $e['event_id'], 'period' => is_numeric($e['period'] ?? null) ? $e['period'] + 0 : null,
            'time' => is_string($e['time'] ?? null) ? substr($e['time'], 0, 8) : null, 'video_sec' => $v];
        if (count($events) >= 500) break;
    }
    $anchors = [];
    foreach ((array) ($s['free_anchors'] ?? []) as $a) {
        if (!is_array($a) || !is_int($a['period'] ?? null) || !preg_match('/^\d{1,3}:\d{2}$/', (string) ($a['time'] ?? ''))) continue;
        $v = num($a['video_sec'] ?? null, 0, 86400);
        if ($v !== null) $anchors[] = ['period' => $a['period'], 'time' => $a['time'], 'video_sec' => $v];
        if (count($anchors) >= 100) break;
    }
    $missing = array_values(array_slice(array_filter((array) ($s['not_in_video'] ?? []), 'is_int'), 0, 500));
    $fixes = [];
    foreach ((array) ($s['game_time_fixes'] ?? []) as $f) {
        if (!is_array($f) || !is_int($f['event_id'] ?? null) || !preg_match('/^\d{1,3}:\d{2}$/', (string) ($f['time'] ?? ''))) continue;
        $fixes[] = ['event_id' => $f['event_id'], 'time' => $f['time']];
        if (count($fixes) >= 100) break;
    }
    $ppStarts = [];
    foreach ((array) ($s['pp_starts'] ?? []) as $x) {
        if (!is_array($x) || !is_int($x['event_id'] ?? null)) continue;
        $v = num($x['video_sec'] ?? null, 0, 86400);
        if ($v !== null) $ppStarts[] = ['event_id' => $x['event_id'], 'video_sec' => $v];
        if (count($ppStarts) >= 100) break;
    }
    $len = fn($k, $min, $max) => is_int($s[$k] ?? null) && $s[$k] >= $min && $s[$k] <= $max ? $s[$k] : null;
    return [
        'format' => 'floortag-sync', 'version' => 2, 'game_id' => $gameId, 'video_id' => $video,
        'period_length_sec' => $len('period_length_sec', 300, 1800), 'overtime_length_sec' => $len('overtime_length_sec', 60, 1200),
        'pause_length_sec' => $len('pause_length_sec', 60, 1800), 'pp_delay_sec' => $len('pp_delay_sec', 0, 180),
        'periods' => (object) $periods, 'events' => $events, 'free_anchors' => $anchors, 'not_in_video' => $missing, 'game_time_fixes' => $fixes, 'pp_starts' => $ppStarts
    ];
}

// ===== Ergänzungen und Änderungen =====
// Ein Sync als Liste einzelner Einträge: Schlüssel → [Vergleichswert, Datensatz].
// p1.start / p1.end, e<id> (gesetztes Ereignis), m<id> („nicht im Video“), pp<id> (Beginn Überzahl),
// f<id> (Spielzeitkorrektur), a<Abschnitt>:<Zeit> (freier Anker), s.<Feld> (Längen und Einstellungen).
const SETTING_FIELDS = ['period_length_sec', 'overtime_length_sec', 'pause_length_sec', 'pp_delay_sec'];
function sync_items(array $s): array {
    $items = [];
    foreach ((array) $s['periods'] as $p => $b) foreach (['start', 'end'] as $k) {
        if (($b[$k] ?? null) !== null) $items["p$p.$k"] = [$b[$k], $b[$k]];
    }
    foreach ($s['events'] as $e) $items["e{$e['event_id']}"] = [$e['video_sec'], $e];
    foreach ($s['not_in_video'] as $id) $items["m$id"] = [1, $id];
    foreach ($s['pp_starts'] as $x) $items["pp{$x['event_id']}"] = [$x['video_sec'], $x];
    foreach ($s['game_time_fixes'] as $f) $items["f{$f['event_id']}"] = [$f['time'], $f];
    foreach ($s['free_anchors'] as $a) $items["a{$a['period']}:{$a['time']}"] = [$a['video_sec'], $a];
    foreach (SETTING_FIELDS as $k) if (($s[$k] ?? null) !== null) $items["s.$k"] = [$s[$k], $s[$k]];
    return $items;
}
function items_sync(array $items, int $gameId, string $video): array {
    $s = ['periods' => [], 'events' => [], 'not_in_video' => [], 'pp_starts' => [], 'game_time_fixes' => [], 'free_anchors' => []];
    foreach ($items as $key => [, $rec]) {
        if (preg_match('/^p(\d)\.(start|end)$/', $key, $m)) $s['periods'][$m[1]][$m[2]] = $rec;
        elseif ($key[0] === 'e') $s['events'][] = $rec;
        elseif ($key[0] === 'm') $s['not_in_video'][] = $rec;
        elseif (str_starts_with($key, 'pp')) $s['pp_starts'][] = $rec;
        elseif ($key[0] === 'f') $s['game_time_fixes'][] = $rec;
        elseif ($key[0] === 'a') $s['free_anchors'][] = $rec;
        elseif (str_starts_with($key, 's.')) $s[substr($key, 2)] = $rec;
    }
    usort($s['events'], fn($a, $b) => $a['video_sec'] <=> $b['video_sec']);
    return sanitize_sync($s + ['format' => 'floortag-sync'], $gameId, $video);
}
function same_value($a, $b): bool {
    return is_float($a) || is_float($b) || is_int($a) || is_int($b) ? abs((float) $a - (float) $b) < 0.05 : $a === $b;
}
// Vergleich mit dem veröffentlichten Stand: [Ergänzungen, Änderungen].
// Ergänzung = neuer Eintrag, der nichts Bestehendes berührt. Änderung = anderer Wert, entfernter Eintrag,
// Ereignis gesetzt, das als „nicht im Video“ markiert war (und umgekehrt), oder eine Spielzeitkorrektur.
// Längen und Einstellungen, die im neuen Stand fehlen, bleiben einfach, wie sie sind.
function diff_items(array $old, array $new): array {
    $adds = []; $changes = [];
    foreach ($new as $key => [$v, $rec]) {
        if (isset($old[$key])) {
            if (!same_value($old[$key][0], $v)) $changes[] = ['key' => $key, 'old' => $old[$key][0], 'new' => $v, 'rec' => $rec];
            continue;
        }
        $id = preg_replace('/^(e|m)/', '', $key);
        $clash = ($key[0] === 'e' && isset($old["m$id"])) || ($key[0] === 'm' && isset($old["e$id"])) || $key[0] === 'f';
        if ($clash) $changes[] = ['key' => $key, 'old' => null, 'new' => $v, 'rec' => $rec];
        else $adds[$key] = [$v, $rec];
    }
    foreach ($old as $key => [$v]) {
        if (!isset($new[$key]) && !str_starts_with($key, 's.')) $changes[] = ['key' => $key, 'old' => $v, 'new' => null, 'rec' => null];
    }
    return [$adds, $changes];
}
function apply_changes(array $items, array $changes): array {
    foreach ($changes as $c) {
        if ($c['new'] === null) unset($items[$c['key']]); else $items[$c['key']] = [$c['new'], $c['rec']];
    }
    return $items;
}

// Für die Anzeige: Änderungen ohne Datensatz
function public_changes(array $changes): array {
    return array_map(fn($c) => ['key' => $c['key'], 'old' => $c['old'], 'new' => $c['new']], $changes);
}
function latest_sync(PDO $db, array $row): array {
    return (sync_version($db, $row['video_id'], $row['latest']) ?? [])['sync'] ?? items_sync([], $row['game_id'], $row['video_id']);
}

// Gibt es das Spiel im Saisonmanager? Zuerst der Cache von game.php, sonst kurzer Abruf
function game_exists(int $id): bool {
    if (is_file(SYNC_CACHE_DIR . "/game-$id.json")) return true;
    $key = getenv('SM_KEY') ?: (defined('SAISONMANAGER_API_KEY') ? SAISONMANAGER_API_KEY : '');
    if ($key === '') return false;
    $ch = curl_init((getenv('SM_UPSTREAM') ?: 'https://saisonmanager.de/api/v2/') . "games/$id.json");
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => UPSTREAM_TIMEOUT, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_USERAGENT => 'FloorTag/0.1 (tag.floorballdashboard.app)', CURLOPT_HTTPHEADER => ['X-Api-Key: ' . $key]]);
    $body = curl_exec($ch);
    $game = curl_getinfo($ch, CURLINFO_HTTP_CODE) === 200 ? json_decode((string) $body, true) : null;
    return is_array($game) && ($game['id'] ?? null) === $id;
}

// ===== Lesen =====
function handle_get(PDO $db): array|object { // leerer Index als {} statt []
    if (isset($_GET['index'])) {
        $out = [];
        foreach ($db->query('SELECT video_id, game_id, latest, updated, events, periods, game_info FROM syncs ORDER BY updated DESC') as $r) {
            $info = $r['game_info'] !== null ? (json_decode($r['game_info'], true) ?: []) : [];
            if (!$info) {
                // Ältere Einträge ohne Eckdaten einmal aus dem Cache von game.php ergänzen
                $info = sync_game_info((int) $r['game_id']);
                if ($info) $db->prepare('UPDATE syncs SET game_info = ? WHERE video_id = ?')->execute([json_encode($info, JSON_UNESCAPED_UNICODE), $r['video_id']]);
            }
            $out[$r['video_id']] = ['game_id' => (int) $r['game_id'], 'version' => (int) $r['latest'], 'updated' => $r['updated'],
                'events' => (int) $r['events'], 'periods' => (int) $r['periods']] + $info;
        }
        return $out ?: (object) [];
    }
    $video = (string) ($_GET['video'] ?? '');
    if (!video_ok($video)) fail(400, 'Ungültige Video-ID.');
    $row = sync_row($db, $video);
    if (!$row) fail(404, 'Für dieses Video gibt es noch keinen veröffentlichten Sync.');
    if (isset($_GET['proposals'])) {
        return ['video_id' => $video, 'proposals' => array_map(fn($p) => ['id' => $p['id'], 'created' => $p['created'], 'base' => $p['base'],
            'changes' => public_changes($p['changes'])], sync_proposals($db, $video))];
    }
    if (isset($_GET['versions'])) {
        $st = $db->prepare('SELECT version, created, events, periods FROM sync_versions WHERE video_id = ? ORDER BY version DESC');
        $st->execute([$video]);
        return ['video_id' => $video, 'versions' => array_map(fn($v) => ['version' => (int) $v['version'], 'created' => $v['created'],
            'events' => (int) $v['events'], 'periods' => (int) $v['periods']], $st->fetchAll())];
    }
    $n = isset($_GET['v']) && ctype_digit((string) $_GET['v']) ? (int) $_GET['v'] : $row['latest'];
    $v = sync_version($db, $video, $n);
    if (!$v) fail(404, "Version $n gibt es nicht (mehr).");
    return ['game_id' => $row['game_id'], 'video_id' => $video, 'version' => $n, 'latest' => $row['latest'],
        'updated' => $v['created'], 'sync' => $v['sync']];
}

// ===== Vorschläge übernehmen oder verwerfen (nur mit Schlüssel) =====
function handle_proposal(PDO $db, array $in, string $video, callable $canEdit): array {
    return ft_transaction($db, function (PDO $db) use ($in, $video, $canEdit): array {
        $row = sync_row($db, $video, true);
        if (!$row) fail(404, 'Für dieses Video gibt es noch keinen veröffentlichten Sync.');
        if (!$canEdit($row)) fail(403, 'Der Bearbeitungsschlüssel fehlt oder passt nicht.');
        $pid = (string) ($in['proposal_id'] ?? '');
        $prop = null;
        foreach (sync_proposals($db, $video) as $p) if ($p['id'] === $pid) $prop = $p;
        if (!$prop) fail(404, 'Diesen Vorschlag gibt es nicht (mehr).');
        $db->prepare('DELETE FROM sync_proposals WHERE video_id = ? AND id = ?')->execute([$video, $pid]);
        if ($in['action'] === 'reject') return ['rejected' => $pid, 'version' => $row['latest']];
        // Eintragsweise auf den neuesten Stand anwenden, damit Ergänzungen anderer erhalten bleiben
        $items = apply_changes(sync_items(latest_sync($db, $row)), $prop['changes']);
        $n = sync_write_version($db, $row, items_sync($items, $row['game_id'], $video));
        return ['accepted' => $pid, 'version' => $n, 'updated' => $row['updated']];
    });
}

// ===== Veröffentlichen =====
function handle_publish(PDO $db, array $in, string $video, string $given, callable $canEdit, ?int $userId): array {
    $gameId = $in['game_id'] ?? null;
    if (!is_array($in['sync'] ?? null)) fail(400, 'Ungültige Anfrage.');
    if (!is_int($gameId) || $gameId <= 0) fail(400, 'Ungültige Spiel-ID.');
    if (($in['sync']['format'] ?? '') !== 'floortag-sync') fail(400, 'Das ist keine FloorTag-Sync-Datei.');
    if (!ft_take_budget($db, 'sync-write', WRITE_BUDGET_PER_MIN)) fail(429, 'Gerade wird viel veröffentlicht. Versuch es in einer Minute noch einmal.');
    $sync = sanitize_sync($in['sync'], $gameId, $video);
    // Abruf beim Saisonmanager nicht innerhalb der Transaktion (kann Sekunden dauern)
    if (!sync_row($db, $video) && !game_exists($gameId)) fail(404, "Spiel $gameId gibt es im Saisonmanager nicht.");

    return ft_transaction($db, function (PDO $db) use ($video, $gameId, $given, $canEdit, $sync, $userId): array {
        $row = sync_row($db, $video, true);
        $token = null;
        if ($row) {
            if ($row['game_id'] !== $gameId) fail(409, 'Dieses Video gehört zu einem anderen Spiel.');
            if (!$canEdit($row)) {
                if ($given !== '') fail(403, 'Der Bearbeitungsschlüssel passt nicht.');
                // Ohne Schlüssel: Ergänzungen sofort übernehmen, Änderungen als Vorschlag ablegen
                $old = sync_items(latest_sync($db, $row));
                [$adds, $changes] = diff_items($old, sync_items($sync));
                $n = $row['latest'];
                if ($adds) $n = sync_write_version($db, $row, items_sync($old + $adds, $gameId, $video));
                $proposal = null; $full = false;
                if ($changes) {
                    $list = sync_proposals($db, $video);
                    $sig = hash('sha256', json_encode(public_changes($changes)));
                    foreach ($list as $p) if ($p['sig'] === $sig) $proposal = $p['id'];  // derselbe Vorschlag schon offen
                    if (!$proposal && count($list) >= MAX_PROPOSALS) $full = true;
                    elseif (!$proposal) {
                        $proposal = bin2hex(random_bytes(4));
                        sync_add_proposal($db, $video, $proposal, $n, $sig, $changes);
                    }
                }
                return ['version' => $n, 'updated' => $row['updated'], 'added' => count($adds), 'changes' => count($changes),
                    'proposal' => $proposal, 'proposals_full' => $full, 'unchanged' => !$adds && !$changes];
            }
        } else {
            $token = bin2hex(random_bytes(16));
            $row = sync_create($db, $video, $gameId, hash('sha256', $token));
            if ($userId !== null) sync_assign($db, $video, $userId, 'me'); // angemeldet: gleich dem eigenen Account zuordnen
        }
        $n = sync_write_version($db, $row, $sync);
        return ['version' => $n, 'updated' => $row['updated']] + ($token ? ['token' => $token] : []) + ($token && $userId !== null ? ['assigned' => 'me'] : []);
    });
}

// ===== Rechte ansehen und Zuordnung ändern =====
function handle_assign(PDO $db, array $in, string $video, callable $tokenOk, ?int $userId): array {
    return ft_transaction($db, function (PDO $db) use ($in, $video, $tokenOk, $userId): array {
        $row = sync_row($db, $video, true);
        if (!$row) fail(404, 'Für dieses Video gibt es noch keinen veröffentlichten Sync.');
        $byToken = $tokenOk($row);
        if (!$byToken && !sync_rights($db, $video, $userId)['assign']) {
            fail(403, sync_rights($db, $video, $userId)['edit'] ? 'Die Zuordnung ändern nur Trainer des Teams.' : 'Der Bearbeitungsschlüssel fehlt oder passt nicht.');
        }
        $to = $in['to'] ?? null;
        if ($to !== 'none' && $userId === null) fail(401, 'Zum Zuordnen bitte anmelden.');
        if (!in_array($to, ['me', 'none'], true) && !is_int($to)) fail(400, 'Unbekanntes Ziel.');
        sync_assign($db, $video, (int) $userId, $to);
        return sync_access_info($db, $video, $userId, $byToken);
    });
}

try {
    $method = $_SERVER['REQUEST_METHOD'];
    if ($method !== 'GET' && $method !== 'POST') fail(405, 'Nur GET und POST sind erlaubt.');
    // Anfrage prüfen, bevor die Datenbank gebraucht wird
    $in = null;
    if ($method === 'POST') {
        $raw = file_get_contents('php://input', false, null, 0, MAX_BODY + 1);
        if (strlen((string) $raw) > MAX_BODY) fail(413, 'Der Sync ist zu groß.');
        $in = json_decode((string) $raw, true);
        if (!is_array($in)) fail(400, 'Ungültige Anfrage.');
        $video = (string) ($in['video_id'] ?? '');
        if (!video_ok($video)) fail(400, 'Ungültige Video-ID.');
    }
    try {
        $db = ft_db();
    } catch (Throwable $e) {
        error_log('FloorTag sync: Datenbank nicht erreichbar: ' . get_class($e) . ' ' . $e->getMessage());
        fail(503, 'Veröffentlichte Syncs sind gerade nicht erreichbar. Versuch es später noch einmal.');
    }
    if ($method === 'GET') respond(200, handle_get($db));

    $given = (string) ($in['token'] ?? '');
    $tokenOk = fn(array $row) => $given !== '' && hash_equals($row['token_hash'], hash('sha256', $given));
    // Anmeldung nur bei JSON-Anfragen: fremde Seiten können per Formular kein application/json schicken
    $json = str_starts_with(strtolower((string) ($_SERVER['CONTENT_TYPE'] ?? '')), 'application/json');
    $user = $json ? ft_session_user($db, (string) ($_COOKIE['ft_session'] ?? '')) : null;
    $userId = $user ? (int) $user['id'] : null;
    $canEdit = fn(array $row) => $tokenOk($row) || sync_rights($db, $row['video_id'], $userId)['edit'];
    $action = $in['action'] ?? null;
    if ($action === 'access') {
        $row = sync_row($db, $video);
        if (!$row) fail(404, 'Für dieses Video gibt es noch keinen veröffentlichten Sync.');
        respond(200, sync_access_info($db, $video, $userId, $tokenOk($row)));
    }
    if ($action === 'assign') respond(200, handle_assign($db, $in, $video, $tokenOk, $userId));
    if ($action === 'accept' || $action === 'reject') respond(200, handle_proposal($db, $in, $video, $canEdit));
    if ($action !== null) fail(400, 'Unbekannte Aktion.');
    respond(200, handle_publish($db, $in, $video, $given, $canEdit, $userId));
} catch (ApiError $e) {
    respond($e->status, ['error' => $e->getMessage()]);
} catch (FtTeamError $e) {
    respond($e->status, ['error' => $e->getMessage()]);
} catch (PDOException $e) {
    // Details nur ins Serverprotokoll. 23000: Schlüssel doppelt, z. B. zwei gleichzeitige erste Veröffentlichungen
    error_log('FloorTag sync: ' . $e->getMessage());
    if ((string) $e->getCode() === '23000') respond(409, ['error' => 'Gerade wurde gleichzeitig etwas geändert. Versuch es noch einmal.']);
    respond(500, ['error' => 'Beim Speichern ist etwas schiefgegangen. Versuch es später noch einmal.']);
}
