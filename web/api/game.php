<?php
/**
 * FloorTag – Saisonmanager-Proxy für ein einzelnes Spiel
 *
 * Aufruf: GET api/game.php?id=58668
 * Liefert die Spiel-JSON aus https://saisonmanager.de/api/v2/games/{id}.json.
 *        GET api/game.php?id=58845&highlights=1
 * Torszenen aus games/{id}/highlights.json (nur Spiele im Tablet-Modus): Video-ID, ob kalibriert,
 * je Tor event_id, Abschnitt und Szene in Videosekunden. Namen und andere Szenen fallen weg.
 * Der API-Key bleibt ausschließlich hier im Backend.
 *
 * - Key aus der Umgebungsvariable SM_KEY (lokal) oder aus config.php (Hosting)
 * - Dateicache: abgeschlossene Spiele lange, laufende nur kurz; bei Ausfall
 *   des Saisonmanagers wird eine vorhandene alte Kopie ausgeliefert
 * - Globales Abrufbudget pro Minute statt IP-Sperren: schützt das Kontingent
 *   des Keys, ohne personenbezogene Daten zu speichern
 * - Kein CORS-Header: Nur das Frontend auf derselben Adresse darf lesen
 */

if (is_file(__DIR__ . '/config.php')) require_once __DIR__ . '/config.php';

const CACHE_DIR = __DIR__ . '/cache';
const TTL_CLOSED = 30 * 24 * 3600;   // abgeschlossene Spiele ändern sich kaum
const TTL_OPEN = 60;                 // laufende oder unvollständige Spiele
const UPSTREAM_TIMEOUT = 8;
const UPSTREAM_BUDGET_PER_MIN = 30;  // Abrufe beim Saisonmanager pro Minute, für alle Nutzer zusammen
const TTL_HIGHLIGHTS = 6 * 3600;     // kalibriert wird oft erst nach dem Spiel

function api_key(): string {
    $k = getenv('SM_KEY');
    if ($k) return $k;
    return defined('SAISONMANAGER_API_KEY') ? SAISONMANAGER_API_KEY : '';
}
function upstream_base(): string {
    // SM_UPSTREAM nur für Tests mit einem lokalen Fake-Server
    return getenv('SM_UPSTREAM') ?: 'https://saisonmanager.de/api/v2/';
}
function fail(int $status, string $message): never {
    http_response_code($status);
    header('Cache-Control: no-store');
    echo json_encode(['error' => $message], JSON_UNESCAPED_UNICODE);
    exit;
}
function is_closed(array $game): bool {
    return ($game['game_status'] ?? '') === 'match_record_closed' && !empty($game['ended']);
}
function send_game(string $body, bool $closed, string $cacheState): never {
    header('X-Cache: ' . $cacheState);
    header('Cache-Control: ' . ($closed ? 'public, max-age=86400' : 'no-store'));
    echo $body;
    exit;
}
// Zählt Abrufe pro Minute in einer Datei; false, wenn das Budget erschöpft ist
function take_budget(): bool {
    $f = fopen(CACHE_DIR . '/budget.json', 'c+');
    if (!$f) return true; // ohne Zähler lieber ausliefern als blockieren
    flock($f, LOCK_EX);
    $minute = intdiv(time(), 60);
    $data = json_decode(stream_get_contents($f) ?: '', true) ?: [];
    $count = ($data['minute'] ?? null) === $minute ? (int) $data['count'] : 0;
    $ok = $count < UPSTREAM_BUDGET_PER_MIN;
    if ($ok) {
        ftruncate($f, 0);
        rewind($f);
        fwrite($f, json_encode(['minute' => $minute, 'count' => $count + 1]));
    }
    flock($f, LOCK_UN);
    fclose($f);
    return $ok;
}

// Abruf beim Saisonmanager: [HTTP-Status, Antwort oder false]
function upstream_get(string $path, string $key): array {
    set_time_limit(UPSTREAM_TIMEOUT + 5);
    $ch = curl_init(upstream_base() . $path);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => UPSTREAM_TIMEOUT,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_USERAGENT => 'FloorTag/0.1 (tag.floorballdashboard.app)',
        CURLOPT_HTTPHEADER => ['X-Api-Key: ' . $key, 'Accept: application/json'],
    ]);
    $response = curl_exec($ch);
    return [curl_getinfo($ch, CURLINFO_HTTP_CODE), $response];
}
// Nur was FloorTag für Sync-Vorschläge braucht: Torszenen ohne Namen
function compact_highlights(?array $h): array {
    $scenes = [];
    foreach (($h['scenes'] ?? []) as $s) {
        if (($s['kind'] ?? '') !== 'goal' || !isset($s['event_id'], $s['start'], $s['end'])) continue;
        $scenes[] = ['event_id' => (int) $s['event_id'], 'period' => (int) ($s['period'] ?? 0),
            'start' => (int) $s['start'], 'end' => (int) $s['end']];
    }
    $video = $h['video_id'] ?? null;
    return ['video_id' => is_string($video) && preg_match('/^[\w-]{11}$/', $video) ? $video : null,
        'calibrated' => isset($h['calibrated']) ? (bool) $h['calibrated'] : null, 'scenes' => $scenes];
}
function send_highlights(string $id): never {
    $file = CACHE_DIR . "/highlights-$id.json";
    $cached = is_file($file) ? file_get_contents($file) : false;
    $fresh = $cached !== false && time() - filemtime($file) < TTL_HIGHLIGHTS;
    $send = function (string $body, string $state) {
        header('X-Cache: ' . $state);
        header('Cache-Control: public, max-age=3600');
        echo $body;
        exit;
    };
    if ($fresh) $send($cached, 'HIT');
    $key = api_key();
    if ($key === '') fail(500, 'Der Proxy ist nicht eingerichtet (API-Key fehlt).');
    if (!take_budget()) {
        if ($cached !== false) $send($cached, 'STALE');
        fail(429, 'Gerade kommen zu viele Anfragen an. Versuch es in einer Minute noch einmal.');
    }
    [$status, $response] = upstream_get("games/$id/highlights.json", $key);
    // 404: Spiel ohne Tablet-Modus, das ist eine gültige Antwort ohne Szenen
    $data = $status === 200 ? json_decode((string) $response, true) : null;
    if ($status === 404 || is_array($data)) {
        $body = json_encode(compact_highlights(is_array($data) ? $data : null), JSON_UNESCAPED_UNICODE);
        $tmp = $file . '.' . getmypid() . '.tmp';
        if (@file_put_contents($tmp, $body) !== false) @rename($tmp, $file);
        $send($body, 'MISS');
    }
    if ($cached !== false) $send($cached, 'STALE');
    if ($status === 401 || $status === 403) fail(502, 'Der Saisonmanager hat den API-Key abgelehnt.');
    fail(502, 'Der Saisonmanager ist gerade nicht erreichbar.');
}

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');

if ($_SERVER['REQUEST_METHOD'] !== 'GET') fail(405, 'Nur GET-Anfragen sind erlaubt.');
$id = $_GET['id'] ?? '';
if (!preg_match('/^\d{1,9}$/', $id)) fail(400, 'Die Spiel-ID muss eine Zahl sein.');

if (!is_dir(CACHE_DIR)) @mkdir(CACHE_DIR, 0755, true);
if (isset($_GET['highlights'])) send_highlights($id);
$cacheFile = CACHE_DIR . "/game-$id.json";

// ── Cache ──
$cached = is_file($cacheFile) ? file_get_contents($cacheFile) : false;
$cachedGame = $cached !== false ? json_decode($cached, true) : null;
if (is_array($cachedGame)) {
    $closed = is_closed($cachedGame);
    $age = time() - filemtime($cacheFile);
    if ($age < ($closed ? TTL_CLOSED : TTL_OPEN)) send_game($cached, $closed, 'HIT');
}

// ── Saisonmanager ──
$key = api_key();
if ($key === '') fail(500, 'Der Proxy ist nicht eingerichtet (API-Key fehlt).');
if (!take_budget()) {
    if (is_array($cachedGame)) send_game($cached, is_closed($cachedGame), 'STALE');
    fail(429, 'Gerade kommen zu viele Anfragen an. Versuch es in einer Minute noch einmal.');
}

[$status, $response] = upstream_get("games/$id.json", $key);
$game = ($response !== false && $status === 200) ? json_decode($response, true) : null;
if (is_array($game) && isset($game['id'])) {
    // Atomar schreiben, damit parallele Aufrufe nie eine halbe Datei lesen
    $tmp = $cacheFile . '.' . getmypid() . '.tmp';
    if (@file_put_contents($tmp, $response) !== false) @rename($tmp, $cacheFile);
    send_game($response, is_closed($game), 'MISS');
}

// Fehlschlag: alte Kopie ist besser als nichts
if (is_array($cachedGame)) send_game($cached, is_closed($cachedGame), 'STALE');
if ($status === 404) fail(404, "Spiel $id gibt es im Saisonmanager nicht.");
if ($status === 401 || $status === 403) fail(502, 'Der Saisonmanager hat den API-Key abgelehnt.');
fail(502, 'Der Saisonmanager ist gerade nicht erreichbar.');
