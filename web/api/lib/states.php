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
 * - Freigabe für ein Team (Schritt 5b, Tabelle state_shares): Mitglieder lesen den Stand eines Spiels, live und nur lesend.
 *   Freigeben kann man nur eigene Stände und nur für Teams, zu denen man gehört.
 */

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/teams.php';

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

// ===== Freigaben für Teams (Schritt 5b) =====

// Teams des Accounts mit Haken, ob der Stand dieses Spiels für sie freigegeben ist; exists: gibt es den Stand am Account?
function ft_state_teams(PDO $db, int $userId, int $gameId, string $video): array {
    $st = $db->prepare('SELECT t.id, t.name, (SELECT COUNT(*) FROM state_shares s WHERE s.user_id = m.user_id AND s.game_id = ? AND s.video_id = ? AND s.team_id = t.id) AS shared
        FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.user_id = ? ORDER BY t.name, t.id');
    $st->execute([$gameId, $video, $userId]);
    return ['exists' => ft_state_get($db, $userId, $gameId, $video) !== null,
        'teams' => array_map(fn($r) => ['id' => (int) $r['id'], 'name' => $r['name'], 'shared' => (int) $r['shared'] > 0], $st->fetchAll())];
}

function ft_state_share(PDO $db, int $userId, int $gameId, string $video, int $teamId, bool $on): void {
    ft_team_need($db, $teamId, $userId);
    if ($on) {
        if (!ft_state_get($db, $userId, $gameId, $video)) state_fail(404, 'Dieses Spiel liegt noch nicht an deinem Account. Warte einen Moment, bis es abgeglichen ist.');
        $db->prepare('DELETE FROM state_shares WHERE user_id = ? AND game_id = ? AND video_id = ? AND team_id = ?')->execute([$userId, $gameId, $video, $teamId]);
        $db->prepare('INSERT INTO state_shares (user_id, game_id, video_id, team_id, created) VALUES (?, ?, ?, ?, ?)')->execute([$userId, $gameId, $video, $teamId, ft_now()]);
    } else {
        $db->prepare('DELETE FROM state_shares WHERE user_id = ? AND game_id = ? AND video_id = ? AND team_id = ?')->execute([$userId, $gameId, $video, $teamId]);
    }
}

// Alle Stände, die in den Teams des Accounts freigegeben sind (auch die eigenen, mine = true).
// von = Account, der freigegeben hat (nur als Nummer, keine Adresse), von_rolle = seine Rolle im Team.
function ft_shared_list(PDO $db, int $userId): array {
    $st = $db->prepare('SELECT s.team_id, t.name AS team_name, s.user_id, sm.role, s.game_id, s.video_id, us.updated, us.meta_json
        FROM state_shares s
        JOIN team_members m ON m.team_id = s.team_id AND m.user_id = ?
        JOIN teams t ON t.id = s.team_id
        JOIN user_states us ON us.user_id = s.user_id AND us.game_id = s.game_id AND us.video_id = s.video_id
        LEFT JOIN team_members sm ON sm.team_id = s.team_id AND sm.user_id = s.user_id
        ORDER BY us.updated DESC');
    $st->execute([$userId]);
    return array_map(fn($r) => ['team_id' => (int) $r['team_id'], 'team_name' => $r['team_name'], 'von' => (int) $r['user_id'],
        'von_rolle' => $r['role'], 'mine' => (int) $r['user_id'] === $userId, 'game_id' => (int) $r['game_id'], 'video_id' => $r['video_id'],
        'updated' => $r['updated'], 'meta' => $r['meta_json'] === null ? null : json_decode($r['meta_json'])], $st->fetchAll());
}

// Freigegebenen Stand lesen: nur als Mitglied des Teams und nur, wenn er für dieses Team freigegeben ist
function ft_shared_get(PDO $db, int $userId, int $teamId, int $von, int $gameId, string $video): ?array {
    if (ft_team_role($db, $teamId, $userId) === null) return null;
    $st = $db->prepare('SELECT COUNT(*) FROM state_shares WHERE user_id = ? AND game_id = ? AND video_id = ? AND team_id = ?');
    $st->execute([$von, $gameId, $video, $teamId]);
    if ((int) $st->fetchColumn() === 0) return null;
    $row = ft_state_get($db, $von, $gameId, $video);
    return $row ? ['game_id' => $row['game_id'], 'video_id' => $row['video_id'], 'updated' => $row['updated'], 'sync' => $row['sync'], 'tags' => $row['tags']] : null;
}
