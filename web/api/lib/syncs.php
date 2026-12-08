<?php
/**
 * FloorTag – Speicher der veröffentlichten Syncs in der Datenbank (Tabellen syncs, sync_versions, sync_proposals)
 *
 * Genutzt von api/sync.php und vom Übernahmeskript lib/import-syncs.php. Schreibende Funktionen erwarten,
 * dass sie innerhalb von ft_transaction() laufen und die Zeile des Videos gesperrt ist (sync_row mit $lock).
 */

require_once __DIR__ . '/db.php';

const SYNC_MAX_VERSIONS = 50;
const SYNC_CACHE_DIR = __DIR__ . '/../cache';

// Kennzahlen für Übersicht und Versionsliste: Ereignisse (gesetzt oder „nicht im Video“), fertige Abschnitte
function sync_summary(array $sync): array {
    $done = 0;
    foreach ((array) ($sync['periods'] ?? []) as $b) if (($b['start'] ?? null) !== null && ($b['end'] ?? null) !== null) $done++;
    return ['events' => count($sync['events'] ?? []) + count($sync['not_in_video'] ?? []), 'periods' => $done];
}

// Eckdaten des Spiels für „Zuletzt gesynct“ aus dem Cache von game.php (nur Teams, Liga, Datum, Ergebnis)
function sync_game_info(int $id): array {
    $file = SYNC_CACHE_DIR . "/game-$id.json";
    $g = is_file($file) ? json_decode((string) file_get_contents($file), true) : null;
    if (!is_array($g) || ($g['id'] ?? null) !== $id) return [];
    $str = fn($v) => is_string($v) ? mb_substr($v, 0, 80) : null;
    return array_filter(['home' => $str($g['home_team_name'] ?? null), 'guest' => $str($g['guest_team_name'] ?? null),
        'date' => $str($g['date'] ?? null), 'league' => $str($g['league_name'] ?? null),
        'league_id' => is_int($g['league_id'] ?? null) ? $g['league_id'] : null, 'result' => $str($g['result_string'] ?? null)],
        fn($v) => $v !== null);
}

// Eintrag eines Videos oder null; mit $lock innerhalb einer Transaktion gesperrt
function sync_row(PDO $db, string $video, bool $lock = false): ?array {
    $st = $db->prepare('SELECT video_id, game_id, token_hash, latest, created, updated FROM syncs WHERE video_id = ?' . ($lock ? ft_for_update($db) : ''));
    $st->execute([$video]);
    $row = $st->fetch();
    if (!$row) return null;
    $row['game_id'] = (int) $row['game_id'];
    $row['latest'] = (int) $row['latest'];
    return $row;
}

// Neuen Eintrag anlegen (noch ohne Version); gibt die Zeile zurück
function sync_create(PDO $db, string $video, int $gameId, string $tokenHash, ?string $created = null): array {
    $created ??= ft_now();
    $db->prepare('INSERT INTO syncs (video_id, game_id, token_hash, latest, created, updated) VALUES (?, ?, ?, 0, ?, ?)')
        ->execute([$video, $gameId, $tokenHash, $created, $created]);
    return ['video_id' => $video, 'game_id' => $gameId, 'token_hash' => $tokenHash, 'latest' => 0, 'created' => $created, 'updated' => $created];
}

// Neue Version schreiben, ältere als SYNC_MAX_VERSIONS löschen, Eintrag nachziehen; gibt die Versionsnummer zurück
function sync_write_version(PDO $db, array &$row, array $sync, ?string $created = null, ?int $n = null): int {
    $n ??= $row['latest'] + 1;
    $created ??= ft_now();
    $sum = sync_summary($sync);
    $db->prepare('INSERT INTO sync_versions (video_id, version, created, events, periods, sync) VALUES (?, ?, ?, ?, ?, ?)')
        ->execute([$row['video_id'], $n, $created, $sum['events'], $sum['periods'], json_encode($sync, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)]);
    $db->prepare('DELETE FROM sync_versions WHERE video_id = ? AND version <= ?')->execute([$row['video_id'], $n - SYNC_MAX_VERSIONS]);
    $info = sync_game_info($row['game_id']);
    $db->prepare('UPDATE syncs SET latest = ?, updated = ?, events = ?, periods = ?, game_info = COALESCE(?, game_info) WHERE video_id = ?')
        ->execute([$n, $created, $sum['events'], $sum['periods'], $info ? json_encode($info, JSON_UNESCAPED_UNICODE) : null, $row['video_id']]);
    $row['latest'] = $n;
    $row['updated'] = $created;
    return $n;
}

// Eine Version: ['version', 'created', 'sync'] oder null
function sync_version(PDO $db, string $video, int $n): ?array {
    $st = $db->prepare('SELECT version, created, sync FROM sync_versions WHERE video_id = ? AND version = ?');
    $st->execute([$video, $n]);
    $v = $st->fetch();
    if (!$v) return null;
    return ['version' => (int) $v['version'], 'created' => $v['created'], 'sync' => json_decode($v['sync'], true)];
}

// Offene Vorschläge eines Videos, älteste zuerst
function sync_proposals(PDO $db, string $video): array {
    $st = $db->prepare('SELECT id, created, base, sig, changes FROM sync_proposals WHERE video_id = ? ORDER BY created, id');
    $st->execute([$video]);
    return array_map(fn($p) => ['id' => $p['id'], 'created' => $p['created'], 'base' => (int) $p['base'], 'sig' => $p['sig'],
        'changes' => json_decode($p['changes'], true)], $st->fetchAll());
}
function sync_add_proposal(PDO $db, string $video, string $id, int $base, string $sig, array $changes, ?string $created = null): void {
    $db->prepare('INSERT INTO sync_proposals (video_id, id, created, base, sig, changes) VALUES (?, ?, ?, ?, ?, ?)')
        ->execute([$video, $id, $created ?? ft_now(), $base, $sig, json_encode($changes, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)]);
}

// Zeitangabe aus den alten Dateien (date('c') in Ortszeit) als ISO-8601 in UTC
function sync_utc(?string $t): string {
    $ts = $t ? strtotime($t) : false;
    return $ts === false ? ft_now() : gmdate('Y-m-d\TH:i:s\Z', $ts);
}
