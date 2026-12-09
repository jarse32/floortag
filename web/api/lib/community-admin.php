<?php
/**
 * FloorTag – Community-Ebenen verwalten (nur Betreiber, per SSH im Ordner api/; lib/ ist per .htaccess gesperrt)
 *
 *   php lib/community-admin.php reports [--alle]   offene (bzw. alle) Meldungen
 *   php lib/community-admin.php hide <Ebene>       ausblenden (wird nicht mehr ausgeliefert, Besitzer kann nicht neu veröffentlichen)
 *   php lib/community-admin.php show <Ebene>       wieder einblenden
 *   php lib/community-admin.php delete <Ebene>     endgültig löschen (mit Versionen und Meldungen)
 *   php lib/community-admin.php close <Meldung>    Meldung erledigt; die Kontaktadresse wird dabei gelöscht
 */

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/community.php';

$db = ft_db();
[$cmd, $arg] = [$argv[1] ?? '', $argv[2] ?? ''];
$id = ctype_digit($arg) ? (int) $arg : 0;
// Adresse des Besitzers, damit der Betreiber ihn über Ausblenden bzw. Löschen informieren kann (Begründung nach Art. 17 DSA)
$owner = function (int $layer) use ($db): ?string {
    $st = $db->prepare('SELECT u.email FROM community_layers l JOIN users u ON u.id = l.user_id WHERE l.id = ?');
    $st->execute([$layer]);
    return $st->fetchColumn() ?: null;
};
switch ($cmd) {
    case 'reports':
        $list = ft_community_reports($db, $arg !== '--alle');
        if (!$list) { echo "Keine Meldungen.\n"; break; }
        foreach ($list as $r) {
            echo "#{$r['id']} {$r['created']} {$r['status']} · Ebene {$r['layer_id']} v{$r['version']}" . ($r['hidden'] ? ' (ausgeblendet)' : '')
                . " · Spiel {$r['game_id']} Video {$r['video_id']} · {$r['reason']}\n  " . str_replace("\n", "\n  ", $r['text'])
                . "\n  Kontakt: " . ($r['contact'] ?? '–') . "\n";
        }
        break;
    case 'hide': case 'show':
        if (!$id || !ft_community_hide($db, $id, $cmd === 'hide')) { fwrite(STDERR, "Ebene $arg nicht gefunden.\n"); exit(1); }
        echo $cmd === 'hide' ? "Ebene $id ausgeblendet. Bitte den Besitzer mit Begründung informieren: " . ($owner($id) ?? '–') . "\n" : "Ebene $id wieder sichtbar.\n";
        break;
    case 'delete':
        if (!$id) { fwrite(STDERR, "Ebene fehlt.\n"); exit(1); }
        $mail = $owner($id);
        ft_transaction($db, fn($db) => ft_community_delete($db, $id));
        echo "Ebene $id gelöscht. Bitte den Besitzer mit Begründung informieren: " . ($mail ?? '–') . "\n";
        break;
    case 'close':
        if (!$id || !ft_community_close_report($db, $id)) { fwrite(STDERR, "Meldung $arg nicht gefunden.\n"); exit(1); }
        echo "Meldung $id erledigt.\n";
        break;
    default:
        fwrite(STDERR, "Aufruf: php lib/community-admin.php reports [--alle] | hide <Ebene> | show <Ebene> | delete <Ebene> | close <Meldung>\n");
        exit(1);
}
