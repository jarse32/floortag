<?php
/**
 * FloorTag – Playlisten am Account (Etappe 6)
 *
 * - Pro Account beliebig viele Playlisten (höchstens PLAYLISTS_PER_USER_MAX), jede als JSON wie im Browser
 *   (js/playlist.js: { id, name, created, updated, items }). Zusammengeführt wird im Browser (planPlaylist);
 *   der Server speichert nur und passt über die Revision auf, dass nichts still überschrieben wird.
 * - Privat: nur der Account selbst liest und schreibt. Fällt mit dem Account weg.
 * - Team (team_id gesetzt): freigeben kann nur der Besitzer und nur für ein Team, in dem er Mitglied ist.
 *   Alle Mitglieder lesen, bearbeiten dürfen der Besitzer und die Trainer des Teams (sie schreiben in die Zeile des
 *   Besitzers, mit Revision). Wer das Team verlässt, nimmt die Freigabe mit (ft_team_remove); Team gelöscht → privat.
 * - Geprüft wird die Form grob (ID, Name, Liste der Einträge, Größe); die Felder der Einträge räumt der Browser auf.
 */

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/teams.php';

const PLAYLIST_MAX_BYTES = 400000;     // 300 Einträge mit Labels und Notizen passen gut hinein
const PLAYLISTS_PER_USER_MAX = 200;
const PLAYLIST_ITEMS_MAX = 300;

final class FtPlaylistError extends RuntimeException {
    public function __construct(public int $status, string $message) { parent::__construct($message); }
}
function playlist_fail(int $status, string $message): never { throw new FtPlaylistError($status, $message); }

function ft_playlist_id_ok($id): bool { return is_string($id) && (bool) preg_match('/^[\w-]{12}$/', $id); }

// Playlist prüfen und als JSON-Text liefern. $data kommt als Objekt (json_decode ohne assoc).
function ft_playlist_json($data, string $id): string {
    if (!is_object($data)) playlist_fail(400, 'Ungültige Playlist.');
    if (($data->id ?? null) !== $id) playlist_fail(400, 'Die ID der Playlist passt nicht.');
    $name = $data->name ?? null;
    if (!is_string($name) || trim($name) === '' || !preg_match('/^.{1,80}$/su', $name)) playlist_fail(400, 'Die Playlist braucht einen Namen (höchstens 80 Zeichen).');
    $items = $data->items ?? null;
    if (!is_array($items) || count($items) > PLAYLIST_ITEMS_MAX) playlist_fail(400, 'Eine Playlist hat höchstens ' . PLAYLIST_ITEMS_MAX . ' Szenen.');
    foreach ($items as $it) {
        if (!is_object($it) || !is_string($it->v ?? null) || !preg_match('/^[\w-]{11}$/', $it->v)
            || !is_numeric($it->s ?? null) || !is_numeric($it->e ?? null)) playlist_fail(400, 'Ungültige Szene in der Playlist.');
    }
    $json = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if ($json === false || strlen($json) > PLAYLIST_MAX_BYTES) playlist_fail(413, 'Die Playlist ist zu groß.');
    return $json;
}

function ft_playlist_row(array $r): array {
    return ['id' => $r['id'], 'rev' => (int) $r['rev'], 'updated' => $r['updated'],
        'team_id' => isset($r['team_id']) ? (int) $r['team_id'] : null, 'data' => json_decode($r['data_json'])];
}

// Kurzliste aller Playlisten eines Accounts (ohne Einträge)
function ft_playlists_list(PDO $db, int $userId): array {
    $st = $db->prepare('SELECT p.id, p.rev, p.updated, p.team_id, t.name AS team_name FROM playlists p LEFT JOIN teams t ON t.id = p.team_id WHERE p.user_id = ? ORDER BY p.updated DESC');
    $st->execute([$userId]);
    return array_map(fn($r) => ['id' => $r['id'], 'rev' => (int) $r['rev'], 'updated' => $r['updated'],
        'team_id' => $r['team_id'] === null ? null : (int) $r['team_id'], 'team_name' => $r['team_name']], $st->fetchAll());
}

function ft_playlist_get(PDO $db, int $userId, string $id, bool $lock = false): ?array {
    $st = $db->prepare('SELECT id, rev, updated, team_id, data_json FROM playlists WHERE user_id = ? AND id = ?' . ($lock ? ft_for_update($db) : ''));
    $st->execute([$userId, $id]);
    $r = $st->fetch();
    return $r ? ft_playlist_row($r) : null;
}

// Speichern. Gibt ['rev', 'updated'] zurück oder ['conflict' => aktuelle Playlist bzw. null]
function ft_playlist_put(PDO $db, int $userId, string $id, int $baseRev, $data): array {
    $json = ft_playlist_json($data, $id);
    return ft_transaction($db, function (PDO $db) use ($userId, $id, $baseRev, $json): array {
        $cur = ft_playlist_get($db, $userId, $id, true);
        if (($cur['rev'] ?? 0) !== $baseRev) return ['conflict' => $cur];
        $now = ft_now();
        if ($cur) {
            $db->prepare('UPDATE playlists SET rev = ?, updated = ?, data_json = ? WHERE user_id = ? AND id = ?')
                ->execute([$cur['rev'] + 1, $now, $json, $userId, $id]);
            return ['rev' => $cur['rev'] + 1, 'updated' => $now];
        }
        $n = $db->prepare('SELECT COUNT(*) FROM playlists WHERE user_id = ?');
        $n->execute([$userId]);
        if ((int) $n->fetchColumn() >= PLAYLISTS_PER_USER_MAX) playlist_fail(409, 'Dein Account hat schon ' . PLAYLISTS_PER_USER_MAX . ' Playlisten. Lösch alte Playlisten.');
        $db->prepare('INSERT INTO playlists (user_id, id, rev, updated, data_json) VALUES (?, ?, 1, ?, ?)')->execute([$userId, $id, $now, $json]);
        return ['rev' => 1, 'updated' => $now];
    });
}

// Löschen, nur wenn die Revision passt. Gibt ['deleted' => true] oder ['conflict' => aktuelle Playlist]
function ft_playlist_delete(PDO $db, int $userId, string $id, int $baseRev): array {
    return ft_transaction($db, function (PDO $db) use ($userId, $id, $baseRev): array {
        $cur = ft_playlist_get($db, $userId, $id, true);
        if (!$cur) return ['deleted' => true];
        if ($cur['rev'] !== $baseRev) return ['conflict' => $cur];
        $db->prepare('DELETE FROM playlists WHERE user_id = ? AND id = ?')->execute([$userId, $id]);
        return ['deleted' => true];
    });
}

// ===== Team-Playlisten =====

// Playlist für ein Team freigeben ($teamId) bzw. wieder privat machen (null). Nur der Besitzer, nur eigene Teams.
function ft_playlist_set_team(PDO $db, int $userId, string $id, ?int $teamId): array {
    if ($teamId !== null) ft_team_need($db, $teamId, $userId);
    if (!ft_playlist_get($db, $userId, $id)) playlist_fail(404, 'Diese Playlist liegt noch nicht an deinem Account. Warte einen Moment, bis sie abgeglichen ist.');
    $db->prepare('UPDATE playlists SET team_id = ?, visibility = ? WHERE user_id = ? AND id = ?')
        ->execute([$teamId, $teamId === null ? 'private' : 'team', $userId, $id]);
    return ['team_id' => $teamId];
}

// Darf $userId die Team-Playlist ($owner, $id) lesen bzw. bearbeiten? Gibt [Zeile, Team, Rolle, darf bearbeiten] oder null.
function ft_team_playlist_access(PDO $db, int $userId, int $owner, string $id, bool $lock = false): ?array {
    $st = $db->prepare('SELECT p.id, p.rev, p.updated, p.team_id, p.data_json, t.name AS team_name, m.role, om.role AS owner_role
        FROM playlists p JOIN teams t ON t.id = p.team_id
        JOIN team_members m ON m.team_id = p.team_id AND m.user_id = ?
        LEFT JOIN team_members om ON om.team_id = p.team_id AND om.user_id = p.user_id
        WHERE p.user_id = ? AND p.id = ?' . ($lock ? ft_for_update($db) : ''));
    $st->execute([$userId, $owner, $id]);
    $r = $st->fetch();
    if (!$r) return null;
    return ['row' => $r, 'can_edit' => $owner === $userId || $r['role'] === 'trainer'];
}

// Playlisten anderer Mitglieder in den Teams des Accounts (ohne Einträge, ohne Adressen)
function ft_team_playlists(PDO $db, int $userId): array {
    $st = $db->prepare('SELECT p.user_id, p.id, p.rev, p.updated, p.team_id, p.data_json, t.name AS team_name, m.role, om.role AS owner_role
        FROM playlists p JOIN teams t ON t.id = p.team_id
        JOIN team_members m ON m.team_id = p.team_id AND m.user_id = ?
        LEFT JOIN team_members om ON om.team_id = p.team_id AND om.user_id = p.user_id
        WHERE p.user_id <> ? ORDER BY p.updated DESC');
    $st->execute([$userId, $userId]);
    $out = [];
    foreach ($st->fetchAll() as $r) {
        $d = json_decode($r['data_json']);
        $out[] = ['von' => (int) $r['user_id'], 'von_rolle' => $r['owner_role'], 'id' => $r['id'], 'rev' => (int) $r['rev'], 'updated' => $r['updated'],
            'team_id' => (int) $r['team_id'], 'team_name' => $r['team_name'], 'name' => is_object($d) ? (string) ($d->name ?? '') : '',
            'items' => is_object($d) && is_array($d->items ?? null) ? count($d->items) : 0, 'can_edit' => $r['role'] === 'trainer'];
    }
    return $out;
}

function ft_team_playlist_get(PDO $db, int $userId, int $owner, string $id): ?array {
    $a = ft_team_playlist_access($db, $userId, $owner, $id);
    if (!$a) return null;
    $r = $a['row'];
    return ['von' => $owner, 'von_rolle' => $r['owner_role'], 'id' => $r['id'], 'rev' => (int) $r['rev'], 'updated' => $r['updated'],
        'team_id' => (int) $r['team_id'], 'team_name' => $r['team_name'], 'can_edit' => $a['can_edit'], 'data' => json_decode($r['data_json'])];
}

// Trainer des Teams (oder der Besitzer) speichern eine Team-Playlist. Gibt ['rev', 'updated'] oder ['conflict' => aktuelle Fassung]
function ft_team_playlist_put(PDO $db, int $userId, int $owner, string $id, int $baseRev, $data): array {
    $json = ft_playlist_json($data, $id);
    return ft_transaction($db, function (PDO $db) use ($userId, $owner, $id, $baseRev, $json): array {
        $a = ft_team_playlist_access($db, $userId, $owner, $id, true);
        if (!$a) playlist_fail(404, 'Diese Playlist ist für dich nicht (mehr) freigegeben.');
        if (!$a['can_edit']) playlist_fail(403, 'Bearbeiten dürfen nur Trainer des Teams.');
        if ((int) $a['row']['rev'] !== $baseRev) return ['conflict' => ft_team_playlist_get($db, $userId, $owner, $id)];
        $now = ft_now();
        $db->prepare('UPDATE playlists SET rev = rev + 1, updated = ?, data_json = ? WHERE user_id = ? AND id = ?')->execute([$now, $json, $owner, $id]);
        return ['rev' => (int) $a['row']['rev'] + 1, 'updated' => $now];
    });
}
