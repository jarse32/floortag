<?php
/**
 * FloorTag – Teams (Logik in lib/teams.php)
 *
 * GET  api/teams.php                                    → { teams: [...] }   eigene Teams (Trainer mit Mitgliedern und Einladungen)
 * GET  api/teams.php?einladung=CODE                     → { team: { name, role } }   was hinter einem Link steckt (ohne Anmeldung)
 * POST api/teams.php { action, ... }                    nur angemeldet, nur JSON:
 *   create { name } · rename { team, name } · delete { team }
 *   invite { team, role } → { link }   (Link nur in dieser Antwort im Klartext) · revoke { team, invite }
 *   join { code } · role { team, user, role } · remove { team, user } · leave { team }
 * Antwort auf POST: { teams: [...] } (neuer Stand), bei invite zusätzlich { link }, bei join zusätzlich { joined }.
 * Jedes Team trägt seine zugeordneten Syncs (syncs), dazu kommen die dem Account zugeordneten (my_syncs).
 */

require_once __DIR__ . '/lib/auth.php';
require_once __DIR__ . '/lib/access.php';

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

function respond(int $status, array $data): never {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

// Teams samt zugeordneten Syncs und die Syncs des Accounts
function teams_payload(PDO $db, int $uid): array {
    $teams = array_map(fn($t) => $t + ['syncs' => syncs_owned($db, 'team_id', $t['id'])], ft_teams_of($db, $uid));
    return ['teams' => $teams, 'my_syncs' => syncs_owned($db, 'user_id', $uid)];
}

try {
    $db = ft_db();
} catch (Throwable $e) {
    error_log('FloorTag teams: Datenbank nicht erreichbar: ' . get_class($e) . ' ' . $e->getMessage());
    respond(503, ['error' => 'Teams sind gerade nicht erreichbar.']);
}

try {
    $method = $_SERVER['REQUEST_METHOD'];
    // Einladung ansehen geht ohne Anmeldung (die Seite zeigt Teamname und Rolle vor dem Beitreten)
    if ($method === 'GET' && isset($_GET['einladung'])) {
        $info = ft_team_invite_info($db, (string) $_GET['einladung']);
        if (!$info) respond(404, ['error' => 'Dieser Einladungslink ist abgelaufen oder wurde zurückgezogen. Bitte das Team um einen neuen.']);
        respond(200, ['team' => ['name' => $info['name'], 'role' => $info['role'], 'expires' => $info['expires']]]);
    }

    $user = ft_session_user($db, (string) ($_COOKIE['ft_session'] ?? ''));
    if (!$user) respond(401, ['error' => 'Bitte melde dich an.']);
    $uid = $user['id'];
    if ($method === 'GET') respond(200, teams_payload($db, $uid));
    if ($method !== 'POST') respond(405, ['error' => 'Nur GET und POST sind erlaubt.']);
    if (!str_starts_with(strtolower((string) ($_SERVER['CONTENT_TYPE'] ?? '')), 'application/json')) respond(415, ['error' => 'Nur JSON wird angenommen.']);
    $in = json_decode((string) file_get_contents('php://input', false, null, 0, 10000), true);
    if (!is_array($in)) respond(400, ['error' => 'Ungültige Anfrage.']);

    $team = is_int($in['team'] ?? null) ? $in['team'] : 0;
    $member = is_int($in['user'] ?? null) ? $in['user'] : 0;
    $extra = [];
    switch ($in['action'] ?? null) {
        case 'create': $extra['created'] = ft_team_create($db, $uid, (string) ($in['name'] ?? '')); break;
        case 'rename': ft_team_rename($db, $uid, $team, (string) ($in['name'] ?? '')); break;
        case 'delete': ft_team_delete($db, $uid, $team); break;
        case 'invite':
            $inv = ft_team_invite($db, $uid, $team, (string) ($in['role'] ?? 'member'));
            $base = ft_db_setting('FT_BASE_URL', 'FLOORTAG_BASE_URL') ?: 'https://tag.floorballdashboard.app';
            $extra['link'] = rtrim($base, '/') . '/team.html#einladung=' . $inv['code'];
            $extra['invite'] = ['id' => $inv['id'], 'role' => $inv['role'], 'expires' => $inv['expires']];
            break;
        case 'revoke': ft_team_revoke($db, $uid, $team, (string) ($in['invite'] ?? '')); break;
        case 'join': $extra['joined'] = ft_team_join($db, $uid, (string) ($in['code'] ?? '')); break;
        case 'role': ft_team_set_role($db, $uid, $team, $member, (string) ($in['role'] ?? '')); break;
        case 'remove': ft_team_remove($db, $uid, $team, $member); break;
        case 'leave': ft_team_remove($db, $uid, $team, $uid); break;
        default: respond(400, ['error' => 'Unbekannte Aktion.']);
    }
    respond(200, teams_payload($db, $uid) + $extra);
} catch (FtTeamError $e) {
    respond($e->status, ['error' => $e->getMessage()]);
} catch (Throwable $e) {
    error_log('FloorTag teams: ' . get_class($e) . ' ' . $e->getMessage());
    respond(500, ['error' => 'Da ist etwas schiefgegangen. Versuch es später noch einmal.']);
}
