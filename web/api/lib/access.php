<?php
/**
 * FloorTag – wer darf einen veröffentlichten Sync bearbeiten? (Etappe 4, Schritt 4b)
 *
 * - Ein Sync kann einem Account oder einem Team gehören (Tabelle sync_owners, genau eins von beiden).
 * - Bearbeiten (veröffentlichen, Vorschläge übernehmen/verwerfen): wer den Bearbeitungsschlüssel hat,
 *   der Account, dem der Sync gehört, und jedes Mitglied des Teams, dem er gehört.
 * - Zuordnung ändern: wer den Schlüssel hat, der Account, dem er gehört, und Trainer des Teams.
 *   Einem Team zuordnen kann man nur, wenn man selbst dazugehört.
 * - Wem ein Sync gehört, erfährt nur, wer ihn bearbeiten darf.
 */

require_once __DIR__ . '/syncs.php';
require_once __DIR__ . '/teams.php';

// ['user_id' => ?int, 'team_id' => ?int, 'team_name' => ?string] oder null
function sync_owner(PDO $db, string $video): ?array {
    $st = $db->prepare('SELECT o.user_id, o.team_id, t.name FROM sync_owners o LEFT JOIN teams t ON t.id = o.team_id WHERE o.video_id = ?');
    $st->execute([$video]);
    $r = $st->fetch();
    if (!$r || ($r['user_id'] === null && $r['team_id'] === null)) return null;
    return ['user_id' => $r['user_id'] === null ? null : (int) $r['user_id'], 'team_id' => $r['team_id'] === null ? null : (int) $r['team_id'],
        'team_name' => $r['name']];
}

// Rechte eines (angemeldeten) Accounts an einem Sync, ohne Schlüssel: ['edit' => bool, 'assign' => bool]
function sync_rights(PDO $db, string $video, ?int $userId): array {
    $o = $userId ? sync_owner($db, $video) : null;
    if (!$o) return ['edit' => false, 'assign' => false];
    if ($o['user_id'] !== null) $mine = $o['user_id'] === $userId;
    else {
        $role = ft_team_role($db, $o['team_id'], $userId);
        return ['edit' => $role !== null, 'assign' => $role === 'trainer'];
    }
    return ['edit' => $mine, 'assign' => $mine];
}

// Zuordnen: $to = 'me' | 'none' | Team-ID. Prüft nur das Ziel; ob jemand zuordnen darf, entscheidet der Aufrufer.
function sync_assign(PDO $db, string $video, int $userId, string|int $to): void {
    if ($to === 'none') {
        $db->prepare('DELETE FROM sync_owners WHERE video_id = ?')->execute([$video]);
        return;
    }
    $user = null; $team = null;
    if ($to === 'me') $user = $userId;
    elseif (is_int($to)) { ft_team_need($db, $to, $userId); $team = $to; }
    else team_fail(400, 'Unbekanntes Ziel.');
    $db->prepare('DELETE FROM sync_owners WHERE video_id = ?')->execute([$video]);
    $db->prepare('INSERT INTO sync_owners (video_id, user_id, team_id, assigned) VALUES (?, ?, ?, ?)')->execute([$video, $user, $team, ft_now()]);
}

// Was die Seite über die Rechte wissen muss (nur für Berechtigte mit Eigentümer, sonst nur die Rechte)
function sync_access_info(PDO $db, string $video, ?int $userId, bool $tokenOk): array {
    $r = sync_rights($db, $video, $userId);
    $edit = $tokenOk || $r['edit'];
    $out = ['can_edit' => $edit, 'can_assign' => $tokenOk || $r['assign'], 'logged_in' => $userId !== null];
    if ($edit) {
        $o = sync_owner($db, $video);
        $out['owner'] = !$o ? null : ($o['user_id'] !== null
            ? ['type' => 'user', 'mine' => $o['user_id'] === $userId]
            : ['type' => 'team', 'id' => $o['team_id'], 'name' => $o['team_name']]);
    }
    if ($userId !== null && $out['can_assign']) {
        // Teams, denen man zuordnen kann (eigene Mitgliedschaften)
        $st = $db->prepare('SELECT t.id, t.name FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.user_id = ? ORDER BY t.name, t.id');
        $st->execute([$userId]);
        $out['teams'] = array_map(fn($t) => ['id' => (int) $t['id'], 'name' => $t['name']], $st->fetchAll());
    }
    return $out;
}

// Syncs eines Teams bzw. Accounts für die Teamseite (Video, Spiel, Eckdaten, Version)
function syncs_owned(PDO $db, string $column, int $id): array {
    if (!in_array($column, ['user_id', 'team_id'], true)) throw new InvalidArgumentException($column);
    $st = $db->prepare("SELECT s.video_id, s.game_id, s.latest, s.updated, s.game_info FROM sync_owners o JOIN syncs s ON s.video_id = o.video_id
        WHERE o.$column = ? ORDER BY s.updated DESC");
    $st->execute([$id]);
    return array_map(fn($r) => ['video_id' => $r['video_id'], 'game_id' => (int) $r['game_id'], 'version' => (int) $r['latest'], 'updated' => $r['updated']]
        + ($r['game_info'] !== null ? (json_decode($r['game_info'], true) ?: []) : []), $st->fetchAll());
}
