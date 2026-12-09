<?php
/**
 * FloorTag – Teams (Etappe 4, Schritt 4a)
 *
 * - Ein Team hat einen Namen und Mitglieder mit der Rolle 'trainer' oder 'member'. Wer es anlegt, ist Trainer.
 * - Einladung über einen Link für viele (14 Tage, zurückziehbar, Rolle wählbar); gespeichert nur der Hash des Codes.
 * - Ein Team hat immer mindestens einen Trainer: der letzte kann nicht austreten und sich nicht herabstufen.
 *   Löscht er seinen Account, wird das dienstälteste Mitglied Trainer (ft_team_handover); ohne Mitglieder fällt das Team weg.
 * - Trainer sehen die E-Mail-Adressen der Mitglieder (zum Verwalten), Mitglieder nur Name, Rolle und Anzahl.
 * Fehler als FtTeamError mit HTTP-Status; die Schnittstelle ist api/teams.php.
 */

require_once __DIR__ . '/db.php';

const TEAM_ROLES = ['trainer', 'member'];
const TEAM_INVITE_SEC = 14 * 86400;
const TEAMS_AS_TRAINER_MAX = 5;   // Teams, die ein Account als Trainer führen kann (bremst Missbrauch)
const TEAM_MEMBERS_MAX = 60;
const TEAM_INVITES_MAX = 10;      // offene Einladungslinks pro Team

final class FtTeamError extends RuntimeException {
    public function __construct(public int $status, string $message) { parent::__construct($message); }
}
function team_fail(int $status, string $message): never { throw new FtTeamError($status, $message); }

// Teamname: Steuerzeichen raus, Leerraum zusammenfassen, 1–80 Zeichen
function ft_team_name(string $name): string {
    $n = trim(preg_replace('/[\x00-\x1F\x7F]/u', '', preg_replace('/\s+/u', ' ', $name) ?? '') ?? ''); // Tabs und Umbrüche werden Leerzeichen
    if ($n === '' || mb_strlen($n) > 80) team_fail(400, 'Der Teamname muss 1 bis 80 Zeichen haben.');
    return $n;
}

function ft_team_role(PDO $db, int $teamId, int $userId): ?string {
    $st = $db->prepare('SELECT role FROM team_members WHERE team_id = ? AND user_id = ?');
    $st->execute([$teamId, $userId]);
    $r = $st->fetchColumn();
    return $r === false ? null : $r;
}
function ft_team_need(PDO $db, int $teamId, int $userId, bool $trainer = false): string {
    $role = ft_team_role($db, $teamId, $userId);
    if ($role === null) team_fail(404, 'Dieses Team gibt es nicht oder du gehörst nicht dazu.');
    if ($trainer && $role !== 'trainer') team_fail(403, 'Das dürfen nur Trainer des Teams.');
    return $role;
}
function ft_team_count(PDO $db, int $teamId, ?string $role = null): int {
    $st = $db->prepare('SELECT COUNT(*) FROM team_members WHERE team_id = ?' . ($role ? ' AND role = ?' : ''));
    $st->execute($role ? [$teamId, $role] : [$teamId]);
    return (int) $st->fetchColumn();
}

function ft_team_create(PDO $db, int $userId, string $name): int {
    $name = ft_team_name($name);
    return ft_transaction($db, function (PDO $db) use ($userId, $name): int {
        $st = $db->prepare("SELECT COUNT(*) FROM team_members WHERE user_id = ? AND role = 'trainer'");
        $st->execute([$userId]);
        if ((int) $st->fetchColumn() >= TEAMS_AS_TRAINER_MAX) team_fail(409, 'Du bist schon in ' . TEAMS_AS_TRAINER_MAX . ' Teams Trainer. Mehr geht im Moment nicht.');
        $now = ft_now();
        $db->prepare('INSERT INTO teams (name, created) VALUES (?, ?)')->execute([$name, $now]);
        $id = (int) $db->lastInsertId();
        $db->prepare("INSERT INTO team_members (team_id, user_id, role, joined) VALUES (?, ?, 'trainer', ?)")->execute([$id, $userId, $now]);
        return $id;
    });
}

function ft_team_rename(PDO $db, int $userId, int $teamId, string $name): void {
    ft_team_need($db, $teamId, $userId, true);
    $db->prepare('UPDATE teams SET name = ? WHERE id = ?')->execute([ft_team_name($name), $teamId]);
}

function ft_team_delete(PDO $db, int $userId, int $teamId): void {
    ft_team_need($db, $teamId, $userId, true);
    ft_transaction($db, function (PDO $db) use ($teamId): void {
        $db->prepare('DELETE FROM team_invites WHERE team_id = ?')->execute([$teamId]);
        $db->prepare('DELETE FROM team_members WHERE team_id = ?')->execute([$teamId]);
        $db->prepare("UPDATE playlists SET team_id = NULL, visibility = 'private' WHERE team_id = ?")->execute([$teamId]); // Team-Playlisten werden wieder privat
        $db->prepare('DELETE FROM teams WHERE id = ?')->execute([$teamId]);
    });
}

// Teams eines Accounts. Trainer bekommen Mitglieder (mit Adresse) und offene Einladungen dazu.
function ft_teams_of(PDO $db, int $userId): array {
    $st = $db->prepare('SELECT t.id, t.name, t.created, m.role, m.joined FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.user_id = ? ORDER BY t.name, t.id');
    $st->execute([$userId]);
    $out = [];
    foreach ($st->fetchAll() as $t) {
        $id = (int) $t['id'];
        $team = ['id' => $id, 'name' => $t['name'], 'created' => $t['created'], 'role' => $t['role'], 'joined' => $t['joined'],
            'members_count' => ft_team_count($db, $id), 'trainers_count' => ft_team_count($db, $id, 'trainer')];
        if ($t['role'] === 'trainer') {
            $m = $db->prepare('SELECT u.id, u.email, m.role, m.joined FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id = ? ORDER BY m.role DESC, m.joined, u.id');
            $m->execute([$id]);
            $team['members'] = array_map(fn($r) => ['id' => (int) $r['id'], 'email' => $r['email'], 'role' => $r['role'], 'joined' => $r['joined'], 'me' => (int) $r['id'] === $userId], $m->fetchAll());
            $i = $db->prepare('SELECT code_hash, role, created, expires FROM team_invites WHERE team_id = ? AND expires > ? ORDER BY created');
            $i->execute([$id, ft_now()]);
            $team['invites'] = array_map(fn($r) => ['id' => substr($r['code_hash'], 0, 16), 'role' => $r['role'], 'created' => $r['created'], 'expires' => $r['expires']], $i->fetchAll());
        }
        $out[] = $team;
    }
    return $out;
}

// ===== Einladungen =====
// Neuer Link-Code (nur jetzt im Klartext); Link: <Basis>/team.html#einladung=<Code>
function ft_team_invite(PDO $db, int $userId, int $teamId, string $role): array {
    ft_team_need($db, $teamId, $userId, true);
    if (!in_array($role, TEAM_ROLES, true)) team_fail(400, 'Unbekannte Rolle.');
    $db->prepare('DELETE FROM team_invites WHERE team_id = ? AND expires <= ?')->execute([$teamId, ft_now()]);
    $st = $db->prepare('SELECT COUNT(*) FROM team_invites WHERE team_id = ?');
    $st->execute([$teamId]);
    if ((int) $st->fetchColumn() >= TEAM_INVITES_MAX) team_fail(409, 'Es gibt schon ' . TEAM_INVITES_MAX . ' offene Einladungslinks. Zieh einen alten zurück.');
    $code = rtrim(strtr(base64_encode(random_bytes(24)), '+/', '-_'), '=');
    $now = time();
    $db->prepare('INSERT INTO team_invites (code_hash, team_id, role, created, expires) VALUES (?, ?, ?, ?, ?)')
        ->execute([hash('sha256', $code), $teamId, $role, gmdate('Y-m-d\TH:i:s\Z', $now), gmdate('Y-m-d\TH:i:s\Z', $now + TEAM_INVITE_SEC)]);
    return ['code' => $code, 'id' => substr(hash('sha256', $code), 0, 16), 'role' => $role, 'expires' => gmdate('Y-m-d\TH:i:s\Z', $now + TEAM_INVITE_SEC)];
}

function ft_team_revoke(PDO $db, int $userId, int $teamId, string $inviteId): void {
    ft_team_need($db, $teamId, $userId, true);
    if (!preg_match('/^[0-9a-f]{16}$/', $inviteId)) team_fail(400, 'Ungültige Einladung.');
    $db->prepare('DELETE FROM team_invites WHERE team_id = ? AND code_hash LIKE ?')->execute([$teamId, $inviteId . '%']);
}

// Was steht hinter einem Einladungscode? ['team_id', 'name', 'role', 'expires'] oder null (unbekannt, abgelaufen, zurückgezogen)
function ft_team_invite_info(PDO $db, string $code): ?array {
    if ($code === '' || strlen($code) > 100) return null;
    $st = $db->prepare('SELECT i.team_id, i.role, i.expires, t.name FROM team_invites i JOIN teams t ON t.id = i.team_id WHERE i.code_hash = ? AND i.expires > ?');
    $st->execute([hash('sha256', $code), ft_now()]);
    $r = $st->fetch();
    return $r ? ['team_id' => (int) $r['team_id'], 'name' => $r['name'], 'role' => $r['role'], 'expires' => $r['expires']] : null;
}

// Beitreten. Wer schon Mitglied ist, wird mit einem Trainer-Link Trainer, sonst bleibt alles, wie es ist.
function ft_team_join(PDO $db, int $userId, string $code): array {
    $info = ft_team_invite_info($db, $code);
    if (!$info) team_fail(404, 'Dieser Einladungslink ist abgelaufen oder wurde zurückgezogen. Bitte das Team um einen neuen.');
    return ft_transaction($db, function (PDO $db) use ($userId, $info): array {
        $role = ft_team_role($db, $info['team_id'], $userId);
        if ($role === null) {
            if (ft_team_count($db, $info['team_id']) >= TEAM_MEMBERS_MAX) team_fail(409, 'Das Team ist voll (' . TEAM_MEMBERS_MAX . ' Mitglieder).');
            $db->prepare('INSERT INTO team_members (team_id, user_id, role, joined) VALUES (?, ?, ?, ?)')->execute([$info['team_id'], $userId, $info['role'], ft_now()]);
            $role = $info['role'];
        } elseif ($role === 'member' && $info['role'] === 'trainer') {
            $db->prepare("UPDATE team_members SET role = 'trainer' WHERE team_id = ? AND user_id = ?")->execute([$info['team_id'], $userId]);
            $role = 'trainer';
        }
        return ['team_id' => $info['team_id'], 'name' => $info['name'], 'role' => $role];
    });
}

// ===== Mitglieder verwalten =====
function ft_team_set_role(PDO $db, int $userId, int $teamId, int $memberId, string $role): void {
    if (!in_array($role, TEAM_ROLES, true)) team_fail(400, 'Unbekannte Rolle.');
    ft_transaction($db, function (PDO $db) use ($userId, $teamId, $memberId, $role): void {
        ft_team_need($db, $teamId, $userId, true);
        $current = ft_team_role($db, $teamId, $memberId);
        if ($current === null) team_fail(404, 'Diese Person gehört nicht zum Team.');
        if ($current === 'trainer' && $role === 'member' && ft_team_count($db, $teamId, 'trainer') <= 1) team_fail(409, 'Ein Team braucht mindestens einen Trainer. Mach erst jemand anderen zum Trainer.');
        $db->prepare('UPDATE team_members SET role = ? WHERE team_id = ? AND user_id = ?')->execute([$role, $teamId, $memberId]);
    });
}

function ft_team_remove(PDO $db, int $userId, int $teamId, int $memberId): void {
    ft_transaction($db, function (PDO $db) use ($userId, $teamId, $memberId): void {
        $self = $memberId === $userId;
        $role = ft_team_need($db, $teamId, $userId, !$self); // austreten darf jeder, andere entfernen nur Trainer
        $current = $self ? $role : ft_team_role($db, $teamId, $memberId);
        if ($current === null) team_fail(404, 'Diese Person gehört nicht zum Team.');
        if ($current === 'trainer' && ft_team_count($db, $teamId, 'trainer') <= 1) {
            team_fail(409, $self ? 'Du bist der einzige Trainer. Mach erst jemand anderen zum Trainer oder lösch das Team.' : 'Ein Team braucht mindestens einen Trainer.');
        }
        $db->prepare('DELETE FROM team_members WHERE team_id = ? AND user_id = ?')->execute([$teamId, $memberId]);
        // Wer geht, nimmt seine Freigaben für dieses Team mit (Schritt 5b)
        $db->prepare('DELETE FROM state_shares WHERE team_id = ? AND user_id = ?')->execute([$teamId, $memberId]);
        $db->prepare("UPDATE playlists SET team_id = NULL, visibility = 'private' WHERE team_id = ? AND user_id = ?")->execute([$teamId, $memberId]);
    });
}

// Vor dem Löschen eines Accounts (innerhalb der Transaktion von ft_delete_user): in Teams, in denen er der einzige
// Trainer ist, wird das dienstälteste andere Mitglied Trainer; Teams ohne andere Mitglieder werden gelöscht.
function ft_team_handover(PDO $db, int $userId): void {
    $st = $db->prepare("SELECT team_id FROM team_members WHERE user_id = ? AND role = 'trainer'");
    $st->execute([$userId]);
    foreach ($st->fetchAll(PDO::FETCH_COLUMN) as $teamId) {
        $teamId = (int) $teamId;
        $others = $db->prepare("SELECT COUNT(*) FROM team_members WHERE team_id = ? AND role = 'trainer' AND user_id <> ?");
        $others->execute([$teamId, $userId]);
        if ((int) $others->fetchColumn() > 0) continue;
        $next = $db->prepare('SELECT user_id FROM team_members WHERE team_id = ? AND user_id <> ? ORDER BY joined, user_id LIMIT 1');
        $next->execute([$teamId, $userId]);
        $heir = $next->fetchColumn();
        if ($heir !== false) {
            $db->prepare("UPDATE team_members SET role = 'trainer' WHERE team_id = ? AND user_id = ?")->execute([$teamId, (int) $heir]);
        } else {
            $db->prepare('DELETE FROM team_invites WHERE team_id = ?')->execute([$teamId]);
            $db->prepare('DELETE FROM team_members WHERE team_id = ?')->execute([$teamId]);
            $db->prepare("UPDATE playlists SET team_id = NULL, visibility = 'private' WHERE team_id = ?")->execute([$teamId]); // Team-Playlisten werden wieder privat
            $db->prepare('DELETE FROM teams WHERE id = ?')->execute([$teamId]);
        }
    }
}
