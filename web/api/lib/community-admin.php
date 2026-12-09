<?php
/**
 * FloorTag – Community-Ebenen verwalten (nur Betreiber, per SSH im Ordner api/; lib/ ist per .htaccess gesperrt)
 *
 *   php lib/community-admin.php reports [--alle]   offene (bzw. alle) Meldungen
 *   php lib/community-admin.php hide <Ebene>       ausblenden (wird nicht mehr ausgeliefert, Besitzer kann nicht neu veröffentlichen)
 *   php lib/community-admin.php show <Ebene>       wieder einblenden
 *   php lib/community-admin.php delete <Ebene>     endgültig löschen (mit Versionen und Meldungen)
 *   php lib/community-admin.php close <Meldung>    Meldung erledigt; die Kontaktadresse wird dabei gelöscht
 * Community-Playlisten und ihre Meldungen mit vorangestelltem p, z. B. hide p3 bzw. close p7.
 */

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/community.php';

$db = ft_db();
[$cmd, $arg] = [$argv[1] ?? '', $argv[2] ?? ''];
$isPl = str_starts_with($arg, 'p');
$num = $isPl ? substr($arg, 1) : $arg;
$id = ctype_digit($num) ? (int) $num : 0;
$what = $isPl ? "Playlist $arg" : "Ebene $arg";
// Adresse des Besitzers, damit der Betreiber ihn über Ausblenden bzw. Löschen informieren kann (Begründung nach Art. 17 DSA)
$owner = function (int $layer) use ($db): ?string {
    $st = $db->prepare($GLOBALS['isPl'] ? 'SELECT u.email FROM community_playlists l JOIN users u ON u.id = l.user_id WHERE l.id = ?'
        : 'SELECT u.email FROM community_layers l JOIN users u ON u.id = l.user_id WHERE l.id = ?');
    $st->execute([$layer]);
    return $st->fetchColumn() ?: null;
};
switch ($cmd) {
    case 'reports':
        $list = ft_community_reports($db, $arg !== '--alle');
        foreach (ft_community_playlist_reports($db, $arg !== '--alle') as $r) {
            echo "#p{$r['id']} {$r['created']} {$r['status']} · Playlist p{$r['playlist_ref']} „{$r['name']}“ v{$r['version']}" . ($r['hidden'] ? ' (ausgeblendet)' : '')
                . " · {$r['reason']}\n  " . str_replace("\n", "\n  ", $r['text']) . "\n  Kontakt: " . ($r['contact'] ?? '–') . "\n";
        }
        if (!$list) { echo "Keine Meldungen zu Community-Tags.\n"; break; }
        foreach ($list as $r) {
            echo "#{$r['id']} {$r['created']} {$r['status']} · Ebene {$r['layer_id']} v{$r['version']}" . ($r['hidden'] ? ' (ausgeblendet)' : '')
                . " · Spiel {$r['game_id']} Video {$r['video_id']} · {$r['reason']}\n  " . str_replace("\n", "\n  ", $r['text'])
                . "\n  Kontakt: " . ($r['contact'] ?? '–') . "\n";
        }
        break;
    case 'hide': case 'show':
        if (!$id || !($isPl ? ft_community_playlist_hide($db, $id, $cmd === 'hide') : ft_community_hide($db, $id, $cmd === 'hide'))) { fwrite(STDERR, "$what nicht gefunden.\n"); exit(1); }
        echo $cmd === 'hide' ? "$what ausgeblendet. Bitte den Besitzer mit Begründung informieren: " . ($owner($id) ?? '–') . "\n" : "$what wieder sichtbar.\n";
        break;
    case 'delete':
        if (!$id) { fwrite(STDERR, "Ebene fehlt.\n"); exit(1); }
        $mail = $owner($id);
        ft_transaction($db, fn($db) => $isPl ? ft_community_playlist_delete($db, $id) : ft_community_delete($db, $id));
        echo "$what gelöscht. Bitte den Besitzer mit Begründung informieren: " . ($mail ?? '–') . "\n";
        break;
    case 'close':
        if (!$id || !($isPl ? ft_community_playlist_close_report($db, $id) : ft_community_close_report($db, $id))) { fwrite(STDERR, "Meldung $arg nicht gefunden.\n"); exit(1); }
        echo "Meldung $arg erledigt.\n";
        break;
    default:
        fwrite(STDERR, "Aufruf: php lib/community-admin.php reports [--alle] | hide <Ebene> | show <Ebene> | delete <Ebene> | close <Meldung>\n");
        exit(1);
}
