<?php
/**
 * FloorTag – Community-Ebene für Tags (Etappe 6, Sichtbarkeit Stufe 3)
 *
 * - Bewusst veröffentlichte Momentaufnahme der eigenen Tag-Ebene eines Videos, nicht live. Pro Account und Video eine
 *   Ebene mit Versionen (höchstens COMMUNITY_MAX_VERSIONS). Nur mit Account; wer veröffentlicht hat, gibt der Server nie aus.
 * - Ohne Personenbezug: ft_community_clean behält nur Code, Team, Videozeit, Ende, Ergebnis, Ort, Schussposition,
 *   Penaltyschießen, Torbeschreibungen (Begriffe und Zahlen) und „Schüsse vollständig“. Keine Spieler, Aufstellungen,
 *   Torhüter-Tags, Kommentare. Gleiche Regeln wie communityLayer() in web/js/community.js (doppelter Filter).
 * - Voraussetzung: Für das Video gibt es einen veröffentlichten Sync zum selben Spiel (daraus kommen die Zeiten der Tore).
 * - Mehrere Ebenen pro Video; „die vollständigste“ zuerst (beschriebene Tore, dann Tags, dann die neueste).
 * - Melden: jeder (auch ohne Account), mit Grund, Text und optionaler Kontaktadresse; der Betreiber bekommt eine Mail
 *   und blendet aus bzw. löscht mit lib/community-admin.php. Ausgeblendete Ebenen liefert der Server nicht mehr aus.
 */

require_once __DIR__ . '/db.php';

const COMMUNITY_MAX_BYTES = 300000;
const COMMUNITY_MAX_TAGS = 5000;
const COMMUNITY_MAX_VERSIONS = 20;
const COMMUNITY_CODES = ['shot', 'penalty_shot', 'faceoff', 'free_hit', 'turnover', 'counter', 'empty_net'];
const COMMUNITY_REPORT_REASONS = ['person', 'wrong', 'abuse', 'other'];
const COMMUNITY_REPORT_TEXT_MAX = 1000;

final class FtCommunityError extends RuntimeException {
    public function __construct(public int $status, string $message) { parent::__construct($message); }
}
function community_fail(int $status, string $message): never { throw new FtCommunityError($status, $message); }

function ft_community_video_ok($v): bool { return is_string($v) && (bool) preg_match('/^[\w-]{11}$/', $v); }

function community_num($v, float $min, float $max): ?float {
    if (!is_int($v) && !is_float($v)) return null;
    if (!is_finite((float) $v) || $v < $min || $v > $max) return null;
    return round((float) $v, 1);
}
function community_meters($v, float $max): ?float {
    if (!is_int($v) && !is_float($v)) return null;
    if (!is_finite((float) $v) || abs($v) > $max) return null;
    return round((float) $v, 2);
}
// Ganze Zahlen ohne Nachkommastellen als int, damit JSON wie im Browser aussieht (120 statt 120.0)
function community_n(float $v): int|float { return floor($v) == $v ? (int) $v : $v; }

// Whitelist: aus beliebigem JSON (als Objekt decodiert) die Community-Ebene { tags, complete, goalDesc } machen
function ft_community_clean($data): array {
    if (!is_object($data)) community_fail(400, 'Ungültige Tag-Ebene.');
    $tags = [];
    foreach (is_array($data->tags ?? null) ? $data->tags : [] as $t) {
        if (!is_object($t) || !in_array($t->code ?? null, COMMUNITY_CODES, true)) continue;
        $v = community_num($t->v ?? null, 0, 86400);
        if ($v === null) continue;
        $o = ['id' => is_string($t->id ?? null) && preg_match('/^[\w-]{1,24}$/', $t->id) ? $t->id : null, 'code' => $t->code, 'v' => community_n($v)];
        $o['team'] = in_array($t->team ?? null, ['home', 'guest'], true) ? $t->team : null;
        foreach (['outcome', 'place'] as $k) if (is_string($t->$k ?? null) && preg_match('/^[a-z0-9_]{1,24}$/', $t->$k)) $o[$k] = $t->$k;
        if (property_exists($t, 'end')) { $e = community_num($t->end, 0, 86400); $o['end'] = $e === null ? null : community_n($e); }
        if (($t->shootout ?? null) === true) $o['shootout'] = true;
        if (is_object($t->loc ?? null)) {
            $x = community_meters($t->loc->x ?? null, 50); $y = community_meters($t->loc->y ?? null, 20);
            if ($x !== null && $y !== null) $o['loc'] = ['x' => community_n($x), 'y' => community_n($y)];
        }
        $tags[] = $o;
    }
    usort($tags, fn($a, $b) => $a['v'] <=> $b['v']);
    if (count($tags) > COMMUNITY_MAX_TAGS) community_fail(400, 'Zu viele Tags (höchstens ' . COMMUNITY_MAX_TAGS . ').');

    $complete = new stdClass();
    foreach (is_object($data->complete ?? null) ? get_object_vars($data->complete) : [] as $p => $c) {
        if (!preg_match('/^[1-5]$/', (string) $p) || !is_object($c)) continue;
        $e = [];
        if (($c->home ?? null) === true) $e['home'] = true;
        if (($c->guest ?? null) === true) $e['guest'] = true;
        if ($e) $complete->{$p} = $e;
    }

    $desc = new stdClass();
    foreach (is_object($data->goalDesc ?? null) ? get_object_vars($data->goalDesc) : [] as $id => $d) {
        if (!preg_match('/^\d{1,12}$/', (string) $id) || !is_object($d)) continue;
        $o = [];
        foreach (get_object_vars($d) as $k => $v) {
            if ($k === 'raw') {
                $raw = [];
                foreach (is_object($v) ? get_object_vars($v) : [] as $f => $n) {
                    $x = community_num($n, 0, 10000);
                    if (preg_match('/^[a-z_]{1,40}$/', (string) $f) && $x !== null) $raw[$f] = community_n($x);
                }
                if ($raw) $o['raw'] = $raw;
            } elseif (preg_match('/^[a-z_]{1,40}$/', (string) $k)) {
                if (is_string($v) && preg_match('/^fb:[a-z0-9_.]{1,80}$/', $v)) $o[$k] = $v;
                elseif (is_array($v)) $o[$k] = array_slice(array_values(array_filter($v, fn($x) => is_string($x) && preg_match('/^fb:[a-z0-9_.]{1,80}$/', $x))), 0, 20);
            }
        }
        if ($o) $desc->{$id} = $o;
    }
    return ['tags' => $tags, 'complete' => $complete, 'goalDesc' => $desc];
}

function community_stats(array $layer): array {
    return ['tags' => count($layer['tags']), 'goals' => count(get_object_vars($layer['goalDesc']))];
}

// Öffentliche Kurzform einer Ebene (ohne Account)
function community_public(array $r, ?int $uid): array {
    return ['id' => (int) $r['id'], 'video_id' => $r['video_id'], 'game_id' => (int) $r['game_id'], 'version' => (int) $r['version'],
        'updated' => $r['updated'], 'tags' => (int) $r['tags'], 'goals' => (int) $r['goals'], 'mine' => $uid !== null && (int) $r['user_id'] === $uid];
}
const COMMUNITY_ORDER = ' ORDER BY goals DESC, tags DESC, updated DESC, id DESC';

// Alle sichtbaren Ebenen eines Videos, die vollständigste zuerst
function ft_community_list(PDO $db, string $video, ?int $uid = null): array {
    $st = $db->prepare('SELECT * FROM community_layers WHERE video_id = ? AND hidden = 0' . COMMUNITY_ORDER);
    $st->execute([$video]);
    return array_map(fn($r) => community_public($r, $uid), $st->fetchAll());
}

// Beste sichtbare Ebene je Spiel (für die Szenen-Seite eines Teams): Spiel-ID → Kurzform
function ft_community_best(PDO $db, array $gameIds, ?int $uid = null): array {
    $ids = array_values(array_unique(array_filter(array_map('intval', $gameIds), fn($i) => $i > 0)));
    if (!$ids) return [];
    $st = $db->prepare('SELECT * FROM community_layers WHERE hidden = 0 AND game_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')' . COMMUNITY_ORDER);
    $st->execute($ids);
    $out = [];
    foreach ($st->fetchAll() as $r) $out[(string) $r['game_id']] ??= community_public($r, $uid);
    return $out;
}

// Eine Ebene mit Daten (neueste oder bestimmte Version); null wenn unbekannt oder ausgeblendet
function ft_community_get(PDO $db, int $id, ?int $version = null, ?int $uid = null): ?array {
    $st = $db->prepare('SELECT * FROM community_layers WHERE id = ? AND hidden = 0');
    $st->execute([$id]);
    $r = $st->fetch();
    if (!$r) return null;
    $st = $db->prepare('SELECT version, created, data_json FROM community_versions WHERE layer_id = ? AND version = ?');
    $st->execute([$id, $version ?? (int) $r['version']]);
    $v = $st->fetch();
    if (!$v) return null;
    $st = $db->prepare('SELECT version, created, tags, goals FROM community_versions WHERE layer_id = ? ORDER BY version DESC');
    $st->execute([$id]);
    $versions = array_map(fn($x) => ['version' => (int) $x['version'], 'created' => $x['created'], 'tags' => (int) $x['tags'], 'goals' => (int) $x['goals']], $st->fetchAll());
    return community_public($r, $uid) + ['shown_version' => (int) $v['version'], 'versions' => $versions, 'data' => json_decode($v['data_json'])];
}

// Eigene Ebene eines Videos (auch ausgeblendete, damit man sieht, dass sie ausgeblendet ist)
function ft_community_mine(PDO $db, int $uid, string $video): ?array {
    $st = $db->prepare('SELECT * FROM community_layers WHERE user_id = ? AND video_id = ?');
    $st->execute([$uid, $video]);
    $r = $st->fetch();
    return $r ? community_public($r, $uid) + ['hidden' => (bool) $r['hidden']] : null;
}

// Alle eigenen Ebenen (für die Übersicht „Deine Spiele“), auch ausgeblendete
function ft_community_mine_all(PDO $db, int $uid): array {
    $st = $db->prepare('SELECT * FROM community_layers WHERE user_id = ? ORDER BY updated DESC');
    $st->execute([$uid]);
    return array_map(fn($r) => community_public($r, $uid) + ['hidden' => (bool) $r['hidden']], $st->fetchAll());
}

// Veröffentlichen: neue Version der eigenen Ebene (bzw. neue Ebene). $data als Objekt.
function ft_community_publish(PDO $db, int $uid, string $video, int $gameId, $data, ?string $now = null): array {
    $now ??= ft_now();
    if (!ft_community_video_ok($video) || $gameId <= 0) community_fail(400, 'Ungültiges Video oder Spiel.');
    $layer = ft_community_clean($data);
    $stats = community_stats($layer);
    if (!$stats['tags'] && !$stats['goals']) community_fail(400, 'Es gibt nichts zu veröffentlichen: keine Tags und keine Torbeschreibungen ohne Personenbezug.');
    $json = json_encode($layer, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (strlen($json) > COMMUNITY_MAX_BYTES) community_fail(413, 'Die Tag-Ebene ist zu groß.');
    return ft_transaction($db, function (PDO $db) use ($uid, $video, $gameId, $now, $stats, $json): array {
        $st = $db->prepare('SELECT game_id FROM syncs WHERE video_id = ?');
        $st->execute([$video]);
        $syncGame = $st->fetchColumn();
        if ($syncGame === false) community_fail(409, 'Veröffentliche zuerst den Sync dieses Videos. Ohne ihn fehlen den anderen die Zeiten der Tore.');
        if ((int) $syncGame !== $gameId) community_fail(409, 'Der veröffentlichte Sync dieses Videos gehört zu einem anderen Spiel.');
        $st = $db->prepare('SELECT * FROM community_layers WHERE user_id = ? AND video_id = ?' . ft_for_update($db));
        $st->execute([$uid, $video]);
        $r = $st->fetch();
        if ($r) {
            if ((int) $r['hidden']) community_fail(403, 'Diese Ebene wurde nach einer Meldung ausgeblendet. Bitte wende dich an den Betreiber.');
            $id = (int) $r['id']; $version = (int) $r['version'] + 1;
            $db->prepare('UPDATE community_layers SET version = ?, updated = ?, tags = ?, goals = ? WHERE id = ?')->execute([$version, $now, $stats['tags'], $stats['goals'], $id]);
        } else {
            $version = 1;
            $db->prepare('INSERT INTO community_layers (user_id, video_id, game_id, version, created, updated, tags, goals) VALUES (?, ?, ?, 1, ?, ?, ?, ?)')
                ->execute([$uid, $video, $gameId, $now, $now, $stats['tags'], $stats['goals']]);
            $id = (int) $db->lastInsertId();
        }
        $db->prepare('INSERT INTO community_versions (layer_id, version, created, tags, goals, data_json) VALUES (?, ?, ?, ?, ?, ?)')
            ->execute([$id, $version, $now, $stats['tags'], $stats['goals'], $json]);
        $db->prepare('DELETE FROM community_versions WHERE layer_id = ? AND version <= ?')->execute([$id, $version - COMMUNITY_MAX_VERSIONS]);
        return ['id' => $id, 'version' => $version, 'updated' => $now] + $stats;
    });
}

// Eigene Ebene zurückziehen: Ebene, Versionen und Meldungen weg
function ft_community_withdraw(PDO $db, int $uid, string $video): bool {
    return ft_transaction($db, function (PDO $db) use ($uid, $video): bool {
        $st = $db->prepare('SELECT id FROM community_layers WHERE user_id = ? AND video_id = ?');
        $st->execute([$uid, $video]);
        $id = $st->fetchColumn();
        if ($id === false) return false;
        ft_community_delete($db, (int) $id);
        return true;
    });
}
function ft_community_delete(PDO $db, int $id): void {
    $db->prepare('DELETE FROM community_reports WHERE layer_id = ?')->execute([$id]);
    $db->prepare('DELETE FROM community_versions WHERE layer_id = ?')->execute([$id]);
    $db->prepare('DELETE FROM community_layers WHERE id = ?')->execute([$id]);
}

// Grund, Text und Kontakt einer Meldung prüfen (Ebenen und Playlisten)
function community_report_check(string $reason, string $text, ?string $contact): array {
    if (!in_array($reason, COMMUNITY_REPORT_REASONS, true)) community_fail(400, 'Bitte wähle einen Grund.');
    $text = trim($text);
    if ($text === '' || !preg_match('/^.{1,' . COMMUNITY_REPORT_TEXT_MAX . '}$/su', $text)) community_fail(400, 'Bitte beschreibe kurz, was nicht stimmt (höchstens ' . COMMUNITY_REPORT_TEXT_MAX . ' Zeichen).');
    $contact = $contact === null ? null : trim($contact);
    if ($contact === '') $contact = null;
    if ($contact !== null && (strlen($contact) > 200 || !filter_var($contact, FILTER_VALIDATE_EMAIL))) community_fail(400, 'Die Kontaktadresse sieht nicht wie eine E-Mail-Adresse aus.');
    return [$reason, $text, $contact];
}

// Melden: speichert die Meldung und gibt sie zurück (die Mail verschickt api/community.php)
function ft_community_report(PDO $db, int $layerId, int $version, string $reason, string $text, ?string $contact, ?string $now = null): array {
    $now ??= ft_now();
    [$reason, $text, $contact] = community_report_check($reason, $text, $contact);
    $st = $db->prepare('SELECT id, video_id, game_id, version FROM community_layers WHERE id = ? AND hidden = 0');
    $st->execute([$layerId]);
    $r = $st->fetch();
    if (!$r) community_fail(404, 'Diese Community-Ebene gibt es nicht (mehr).');
    if ($version < 1 || $version > (int) $r['version']) $version = (int) $r['version'];
    $db->prepare('INSERT INTO community_reports (layer_id, version, reason, text, contact, created) VALUES (?, ?, ?, ?, ?, ?)')
        ->execute([$layerId, $version, $reason, $text, $contact, $now]);
    return ['id' => (int) $db->lastInsertId(), 'layer_id' => $layerId, 'version' => $version, 'video_id' => $r['video_id'], 'game_id' => (int) $r['game_id'],
        'reason' => $reason, 'text' => $text, 'contact' => $contact, 'created' => $now];
}

// Betreiber: ausblenden bzw. wieder zeigen, offene Meldungen
function ft_community_hide(PDO $db, int $id, bool $hidden): bool {
    $st = $db->prepare('UPDATE community_layers SET hidden = ? WHERE id = ?');
    $st->execute([$hidden ? 1 : 0, $id]);
    return $st->rowCount() > 0;
}
function ft_community_reports(PDO $db, bool $openOnly = true): array {
    return $db->query('SELECT r.*, l.video_id, l.game_id, l.hidden FROM community_reports r JOIN community_layers l ON l.id = r.layer_id'
        . ($openOnly ? " WHERE r.status = 'open'" : '') . ' ORDER BY r.id')->fetchAll();
}
// Meldung erledigen; die Kontaktadresse wird dabei gelöscht (nur so lange gespeichert, wie sie gebraucht wird)
function ft_community_close_report(PDO $db, int $id): bool {
    $st = $db->prepare("UPDATE community_reports SET status = 'closed', contact = NULL WHERE id = ?");
    $st->execute([$id]);
    return $st->rowCount() > 0;
}

// ===== Community-Playlisten =====
// Gefilterte Kopie einer eigenen Playlist (js/community.js: communityPlaylist). Eine pro Account und Playlist,
// gespeichert wird nur die neueste Version. Wer veröffentlicht hat, gibt der Server nie aus.
const COMMUNITY_PERSON_LABEL = '/^(?:Spieler|Gegenspieler|Vorlage|Auf dem Feld|Kommentar)|^Torhüter$/u';
const COMMUNITY_PLAYLIST_ITEMS_MAX = 300;
const COMMUNITY_PLAYLIST_MAX_BYTES = 400000;

function community_str($v, int $max): string {
    if (!is_string($v)) return '';
    return preg_match('/^.{0,' . $max . '}$/su', $v) ? $v : mb_substr($v, 0, $max);
}
// Whitelist für eine Playlist (als Objekt decodiert) → Array { id, name, items }
function ft_community_playlist_clean($d, string $id): array {
    if (!is_object($d) || ($d->id ?? null) !== $id) community_fail(400, 'Ungültige Playlist.');
    $name = trim(preg_replace('/\s+/u', ' ', community_str($d->name ?? '', 80)));
    if ($name === '') community_fail(400, 'Die Playlist braucht einen Namen.');
    $items = [];
    foreach (is_array($d->items ?? null) ? array_slice($d->items, 0, COMMUNITY_PLAYLIST_ITEMS_MAX) : [] as $x) {
        if (!is_object($x) || !ft_community_video_ok($x->v ?? null)) continue;
        $s = community_num($x->s ?? null, 0, 86400); $e = community_num($x->e ?? null, 0, 86400);
        if ($s === null || $e === null || $e <= $s) continue;
        $labels = [];
        foreach (is_array($x->labels ?? null) ? array_slice($x->labels, 0, 40) : [] as $l) {
            if (!is_array($l) || count($l) !== 2 || !is_string($l[0]) || !is_string($l[1])) continue;
            if (preg_match(COMMUNITY_PERSON_LABEL, $l[0])) continue;
            $labels[] = [community_str($l[0], 60), community_str($l[1], 300)];
        }
        $idOrNull = fn($v) => (is_int($v) || (is_string($v) && preg_match('/^[\w-]{1,24}$/', $v))) ? $v : null;
        $items[] = [
            'id' => is_string($x->id ?? null) && preg_match('/^[\w-]{8}$/', $x->id) ? $x->id : substr(bin2hex(random_bytes(4)), 0, 8),
            'g' => is_int($x->g ?? null) ? $x->g : 0, 'v' => $x->v, 's' => community_n($s), 'e' => community_n($e),
            'code' => community_str($x->code ?? '', 120), 'side' => in_array($x->side ?? null, ['home', 'guest'], true) ? $x->side : null,
            'kind' => community_str($x->kind ?? '', 30) ?: null, 'labels' => $labels,
            'date' => community_str($x->date ?? '', 10), 'opp' => community_str($x->opp ?? '', 120), 'home' => ($x->home ?? false) === true,
            'result' => community_str($x->result ?? '', 40), 'team' => community_str($x->team ?? '', 120),
            'ev' => $idOrNull($x->ev ?? null), 'tag' => $idOrNull($x->tag ?? null),
            'vocab' => array_values(array_filter(is_array($x->vocab ?? null) ? array_slice($x->vocab, 0, 60) : [], fn($v) => is_string($v) && preg_match('/^fb:[a-z0-9_.]{1,80}$/', $v))),
            'note' => '',
        ];
    }
    if (!$items) community_fail(400, 'Die Playlist hat keine Szenen.');
    return ['id' => $id, 'name' => $name, 'items' => $items];
}

function community_playlist_public(array $r, ?int $uid): array {
    return ['id' => (int) $r['id'], 'name' => $r['name'], 'version' => (int) $r['version'], 'updated' => $r['updated'],
        'items' => (int) $r['items'], 'games' => (int) $r['games'], 'teams' => json_decode($r['teams_json'], true) ?: [],
        'mine' => $uid !== null && (int) $r['user_id'] === $uid];
}

// Neueste sichtbare Community-Playlisten (höchstens $limit)
function ft_community_playlists(PDO $db, ?int $uid = null, int $limit = 100): array {
    $st = $db->prepare('SELECT id, user_id, name, version, updated, items, games, teams_json FROM community_playlists WHERE hidden = 0 ORDER BY updated DESC, id DESC LIMIT ' . max(1, min(500, $limit)));
    $st->execute();
    return array_map(fn($r) => community_playlist_public($r, $uid), $st->fetchAll());
}
function ft_community_playlist_get(PDO $db, int $id, ?int $uid = null): ?array {
    $st = $db->prepare('SELECT * FROM community_playlists WHERE id = ? AND hidden = 0');
    $st->execute([$id]);
    $r = $st->fetch();
    return $r ? community_playlist_public($r, $uid) + ['data' => json_decode($r['data_json'])] : null;
}
// Eigene Veröffentlichung einer Playlist (auch ausgeblendet)
function ft_community_playlist_mine(PDO $db, int $uid, string $playlistId): ?array {
    $st = $db->prepare('SELECT * FROM community_playlists WHERE user_id = ? AND playlist_id = ?');
    $st->execute([$uid, $playlistId]);
    $r = $st->fetch();
    return $r ? community_playlist_public($r, $uid) + ['hidden' => (bool) $r['hidden'], 'data' => json_decode($r['data_json'])] : null;
}

function ft_community_playlist_publish(PDO $db, int $uid, string $playlistId, $data, ?string $now = null): array {
    $now ??= ft_now();
    if (!is_string($playlistId) || !preg_match('/^[\w-]{12}$/', $playlistId)) community_fail(400, 'Ungültige Playlist.');
    $pl = ft_community_playlist_clean($data, $playlistId);
    $json = json_encode($pl, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (strlen($json) > COMMUNITY_PLAYLIST_MAX_BYTES) community_fail(413, 'Die Playlist ist zu groß.');
    $teams = array_values(array_unique(array_filter(array_column($pl['items'], 'team'))));
    sort($teams);
    $games = count(array_unique(array_map(fn($x) => $x['g'] . ':' . $x['v'], $pl['items'])));
    return ft_transaction($db, function (PDO $db) use ($uid, $playlistId, $pl, $json, $teams, $games, $now): array {
        $st = $db->prepare('SELECT id, version, hidden FROM community_playlists WHERE user_id = ? AND playlist_id = ?' . ft_for_update($db));
        $st->execute([$uid, $playlistId]);
        $r = $st->fetch();
        $tj = json_encode(array_slice($teams, 0, 20), JSON_UNESCAPED_UNICODE);
        if ($r) {
            if ((int) $r['hidden']) community_fail(403, 'Diese Playlist wurde nach einer Meldung ausgeblendet. Bitte wende dich an den Betreiber.');
            $id = (int) $r['id']; $version = (int) $r['version'] + 1;
            $db->prepare('UPDATE community_playlists SET name = ?, version = ?, updated = ?, items = ?, games = ?, teams_json = ?, data_json = ? WHERE id = ?')
                ->execute([$pl['name'], $version, $now, count($pl['items']), $games, $tj, $json, $id]);
        } else {
            $version = 1;
            $db->prepare('INSERT INTO community_playlists (user_id, playlist_id, name, version, created, updated, items, games, teams_json, data_json) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)')
                ->execute([$uid, $playlistId, $pl['name'], $now, $now, count($pl['items']), $games, $tj, $json]);
            $id = (int) $db->lastInsertId();
        }
        return ['id' => $id, 'version' => $version, 'updated' => $now, 'items' => count($pl['items'])];
    });
}
function ft_community_playlist_withdraw(PDO $db, int $uid, string $playlistId): bool {
    return ft_transaction($db, function (PDO $db) use ($uid, $playlistId): bool {
        $st = $db->prepare('SELECT id FROM community_playlists WHERE user_id = ? AND playlist_id = ?');
        $st->execute([$uid, $playlistId]);
        $id = $st->fetchColumn();
        if ($id === false) return false;
        ft_community_playlist_delete($db, (int) $id);
        return true;
    });
}
function ft_community_playlist_delete(PDO $db, int $id): void {
    $db->prepare('DELETE FROM community_playlist_reports WHERE playlist_ref = ?')->execute([$id]);
    $db->prepare('DELETE FROM community_playlists WHERE id = ?')->execute([$id]);
}
function ft_community_playlist_report(PDO $db, int $id, string $reason, string $text, ?string $contact, ?string $now = null): array {
    $now ??= ft_now();
    [$reason, $text, $contact] = community_report_check($reason, $text, $contact);
    $st = $db->prepare('SELECT id, version, name FROM community_playlists WHERE id = ? AND hidden = 0');
    $st->execute([$id]);
    $r = $st->fetch();
    if (!$r) community_fail(404, 'Diese Community-Playlist gibt es nicht (mehr).');
    $db->prepare('INSERT INTO community_playlist_reports (playlist_ref, version, reason, text, contact, created) VALUES (?, ?, ?, ?, ?, ?)')
        ->execute([$id, (int) $r['version'], $reason, $text, $contact, $now]);
    return ['id' => (int) $db->lastInsertId(), 'playlist' => $id, 'version' => (int) $r['version'], 'name' => $r['name'],
        'reason' => $reason, 'text' => $text, 'contact' => $contact, 'created' => $now];
}
function ft_community_playlist_hide(PDO $db, int $id, bool $hidden): bool {
    $st = $db->prepare('UPDATE community_playlists SET hidden = ? WHERE id = ?');
    $st->execute([$hidden ? 1 : 0, $id]);
    return $st->rowCount() > 0;
}
function ft_community_playlist_reports(PDO $db, bool $openOnly = true): array {
    return $db->query('SELECT r.*, p.name, p.hidden FROM community_playlist_reports r JOIN community_playlists p ON p.id = r.playlist_ref'
        . ($openOnly ? " WHERE r.status = 'open'" : '') . ' ORDER BY r.id')->fetchAll();
}
function ft_community_playlist_close_report(PDO $db, int $id): bool {
    $st = $db->prepare("UPDATE community_playlist_reports SET status = 'closed', contact = NULL WHERE id = ?");
    $st->execute([$id]);
    return $st->rowCount() > 0;
}
