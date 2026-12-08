<?php
/**
 * FloorTag – Übernahme der veröffentlichten Syncs aus den alten Dateien (api/data/syncs/) in die Datenbank
 *
 * Nur auf der Kommandozeile (im Ordner api/):
 *   php lib/import-syncs.php --dry-run    zeigt, was übernommen würde (läuft in einer Transaktion, die zurückgerollt wird)
 *   php lib/import-syncs.php              übernimmt
 *   php lib/import-syncs.php <Ordner>     anderer Quellordner (Tests)
 *
 * Wiederholbar: Videos, die schon in der Datenbank stehen, werden übersprungen; hat die Datei-Fassung desselben
 * Syncs (gleicher Schlüssel) inzwischen neuere Versionen, kommen nur diese dazu. Die Dateien bleiben unverändert
 * liegen (Sicherung). Zeiten werden nach UTC umgerechnet.
 */

if (PHP_SAPI !== 'cli') { http_response_code(403); exit; }

require_once __DIR__ . '/syncs.php';

final class DryRun extends Exception {}

$args = array_slice($argv, 1);
$dry = in_array('--dry-run', $args, true);
$dir = array_values(array_filter($args, fn($a) => $a !== '--dry-run'))[0] ?? __DIR__ . '/../data/syncs';
if (!is_dir($dir)) { fwrite(STDERR, "Ordner fehlt: $dir\n"); exit(1); }

$read = function (string $file): ?array {
    if (!is_file($file)) return null;
    $d = json_decode((string) file_get_contents($file), true);
    return is_array($d) ? $d : null;
};
$index = $read("$dir/index.json") ?? [];
$db = ft_db();
$stats = ['neu' => 0, 'ergänzt' => 0, 'übersprungen' => 0, 'fehlerhaft' => 0];

foreach (scandir($dir) as $video) {
    if (!preg_match('/^[\w-]{11}$/', $video) || !is_dir("$dir/$video")) continue;
    $meta = $read("$dir/$video/meta.json");
    if (!$meta || !is_int($meta['game_id'] ?? null) || !is_string($meta['token_hash'] ?? null) || ($meta['video_id'] ?? '') !== $video) {
        echo "FEHLER  $video: meta.json fehlt oder ist unvollständig\n"; $stats['fehlerhaft']++; continue;
    }
    // Vorhandene Versionen aufsteigend (ältere als SYNC_MAX_VERSIONS gibt es schon nicht mehr)
    $versions = [];
    foreach (glob("$dir/$video/v*.json") as $f) {
        $v = $read($f);
        if ($v && is_int($v['version'] ?? null) && is_array($v['sync'] ?? null)) $versions[$v['version']] = $v;
    }
    ksort($versions);
    if (!$versions) { echo "FEHLER  $video: keine Version lesbar\n"; $stats['fehlerhaft']++; continue; }
    $proposals = $read("$dir/$video/proposals.json") ?? [];

    try {
        $result = ft_transaction($db, function (PDO $db) use ($video, $meta, $versions, $proposals, $index, $dry): array {
            $row = sync_row($db, $video, true);
            $added = 0; $props = 0;
            if (!$row) {
                $row = sync_create($db, $video, $meta['game_id'], $meta['token_hash'], sync_utc($meta['created'] ?? null));
                foreach ($versions as $n => $v) { sync_write_version($db, $row, $v['sync'], sync_utc($v['created'] ?? null), $n); $added++; }
                foreach ($proposals as $p) {
                    if (!is_string($p['id'] ?? null) || !is_array($p['changes'] ?? null)) continue;
                    $sig = $p['sig'] ?? hash('sha256', json_encode(array_map(fn($c) => ['key' => $c['key'], 'old' => $c['old'], 'new' => $c['new']], $p['changes'])));
                    sync_add_proposal($db, $video, $p['id'], (int) ($p['base'] ?? 0), $sig, $p['changes'], sync_utc($p['created'] ?? null));
                    $props++;
                }
                // Eckdaten aus dem alten Index, falls der Cache von game.php sie nicht mehr hat
                $info = array_intersect_key($index[$video] ?? [], array_flip(['home', 'guest', 'date', 'league', 'league_id', 'result']));
                if ($info) $db->prepare('UPDATE syncs SET game_info = COALESCE(game_info, ?) WHERE video_id = ?')->execute([json_encode($info, JSON_UNESCAPED_UNICODE), $video]);
                $kind = 'neu';
            } elseif (hash_equals($row['token_hash'], $meta['token_hash']) && max(array_keys($versions)) > $row['latest']) {
                foreach ($versions as $n => $v) if ($n > $row['latest']) { sync_write_version($db, $row, $v['sync'], sync_utc($v['created'] ?? null), $n); $added++; }
                $kind = 'ergänzt';
            } else {
                $kind = 'übersprungen';
            }
            if ($dry) throw new DryRun(json_encode([$kind, $added, $props]));
            return [$kind, $added, $props];
        });
    } catch (DryRun $e) {
        $result = json_decode($e->getMessage(), true);
    } catch (Throwable $e) {
        echo "FEHLER  $video: " . $e->getMessage() . "\n"; $stats['fehlerhaft']++; continue;
    }
    [$kind, $added, $props] = $result;
    $stats[$kind]++;
    if ($kind !== 'übersprungen') printf("%-12s %s: Spiel %d, %d Version(en), %d Vorschlag/Vorschläge\n", $kind, $video, $meta['game_id'], $added, $props);
}

echo ($dry ? "Probelauf, nichts gespeichert. " : '') . implode(', ', array_map(fn($k, $v) => "$v $k", array_keys($stats), $stats)) . "\n";
exit($stats['fehlerhaft'] ? 1 : 0);
