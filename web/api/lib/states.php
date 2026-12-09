<?php
/**
 * FloorTag – eigener Stand pro Account (Etappe 4, Schritt 5a)
 *
 * - Pro Account, Spiel und Video ein Stand: Sync-Ebene, Tag-Ebene und Eckdaten, jeweils das JSON aus dem Browser
 *   (floortag:…, floortag-tags:…, floortag-meta:…). Zusammengeführt wird im Browser (js/cloudmerge.js);
 *   der Server speichert nur und passt über die Revision auf, dass nichts still überschrieben wird.
 * - Schreiben nur mit der Revision, auf der der Browser aufbaut (base_rev, 0 = neu). Passt sie nicht, gibt es den
 *   aktuellen Stand zurück (Konflikt), der Browser führt zusammen und versucht es erneut.
 * - Nur der Account selbst liest und schreibt seine Stände. Fällt mit dem Account weg.
 */

require_once __DIR__ . '/db.php';

const STATE_MAX_BYTES = 600000;   // je Ebene (JSON); 400 Tags sind etwa 80 kB
const STATES_PER_USER_MAX = 2000;

final class FtStateError extends RuntimeException {
    public function __construct(public int $status, string $message) { parent::__construct($message); }
}
function state_fail(int $status, string $message): never { throw new FtStateError($status, $message); }

function ft_state_video_ok(string $v): bool { return (bool) preg_match('/^([\w-]{11}|ohne-video)$/', $v); }

// Ebene prüfen und als JSON-Text speichern (null bleibt null). Ebenen kommen als Objekte (json_decode ohne assoc),
// damit ein leeres {} nicht zu [] wird (im Browser wäre das eine Liste statt eines Objekts).
function ft_state_json($layer, string $what): ?string {
    if ($layer === null) return null;
    if (!is_array($layer) && !is_object($layer)) state_fail(400, "Ungültige Angaben ($what).");
    $json = json_encode($layer, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if ($json === false || strlen($json) > STATE_MAX_BYTES) state_fail(413, "Der Stand ist zu groß ($what).");
    return $json;
}

function ft_state_row(array $r): array {
    $dec = fn($j) => $j === null ? null : json_decode($j); // als Objekte, siehe ft_state_json
    return ['game_id' => (int) $r['game_id'], 'video_id' => $r['video_id'], 'rev' => (int) $r['rev'], 'updated' => $r['updated'],
        'sync' => $dec($r['sync_json']), 'tags' => $dec($r['tags_json']), 'meta' => $dec($r['meta_json'])];
}

// Kurzliste aller Stände eines Accounts (ohne Inhalte)
function ft_states_list(PDO $db, int $userId): array {
    $st = $db->prepare('SELECT game_id, video_id, rev, updated FROM user_states WHERE user_id = ? ORDER BY updated DESC');
    $st->execute([$userId]);
    return array_map(fn($r) => ['game_id' => (int) $r['game_id'], 'video_id' => $r['video_id'], 'rev' => (int) $r['rev'], 'updated' => $r['updated']], $st->fetchAll());
}

function ft_state_get(PDO $db, int $userId, int $gameId, string $video, bool $lock = false): ?array {
    $st = $db->prepare('SELECT * FROM user_states WHERE user_id = ? AND game_id = ? AND video_id = ?' . ($lock ? ft_for_update($db) : ''));
    $st->execute([$userId, $gameId, $video]);
    $r = $st->fetch();
    return $r ? ft_state_row($r) : null;
}

// Speichern. Gibt ['rev', 'updated'] zurück oder ['conflict' => aktueller Stand bzw. null, wenn es keinen gibt]
function ft_state_put(PDO $db, int $userId, int $gameId, string $video, int $baseRev, $sync, $tags, $meta): array {
    $sj = ft_state_json($sync, 'Sync'); $tj = ft_state_json($tags, 'Tags'); $mj = ft_state_json($meta, 'Eckdaten');
    return ft_transaction($db, function (PDO $db) use ($userId, $gameId, $video, $baseRev, $sj, $tj, $mj): array {
        $cur = ft_state_get($db, $userId, $gameId, $video, true);
        if (($cur['rev'] ?? 0) !== $baseRev) return ['conflict' => $cur];
        $now = ft_now();
        if ($cur) {
            $db->prepare('UPDATE user_states SET rev = ?, updated = ?, sync_json = ?, tags_json = ?, meta_json = ? WHERE user_id = ? AND game_id = ? AND video_id = ?')
                ->execute([$cur['rev'] + 1, $now, $sj, $tj, $mj, $userId, $gameId, $video]);
            return ['rev' => $cur['rev'] + 1, 'updated' => $now];
        }
        $n = $db->prepare('SELECT COUNT(*) FROM user_states WHERE user_id = ?');
        $n->execute([$userId]);
        if ((int) $n->fetchColumn() >= STATES_PER_USER_MAX) state_fail(409, 'Dein Account hat schon ' . STATES_PER_USER_MAX . ' Spiele. Lösch alte Spiele in der Übersicht.');
        $db->prepare('INSERT INTO user_states (user_id, game_id, video_id, rev, updated, sync_json, tags_json, meta_json) VALUES (?, ?, ?, 1, ?, ?, ?, ?)')
            ->execute([$userId, $gameId, $video, $now, $sj, $tj, $mj]);
        return ['rev' => 1, 'updated' => $now];
    });
}

// Löschen, nur wenn die Revision passt. Gibt ['deleted' => true] oder ['conflict' => aktueller Stand bzw. null]
function ft_state_delete(PDO $db, int $userId, int $gameId, string $video, int $baseRev): array {
    return ft_transaction($db, function (PDO $db) use ($userId, $gameId, $video, $baseRev): array {
        $cur = ft_state_get($db, $userId, $gameId, $video, true);
        if (!$cur) return ['deleted' => true];
        if ($cur['rev'] !== $baseRev) return ['conflict' => $cur];
        $db->prepare('DELETE FROM user_states WHERE user_id = ? AND game_id = ? AND video_id = ?')->execute([$userId, $gameId, $video]);
        return ['deleted' => true];
    });
}
