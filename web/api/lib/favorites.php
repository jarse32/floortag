<?php
/**
 * FloorTag – Sterne („Griffbereit“) am Account
 *
 * Ein Stern merkt sich eine Playlist (eigene, aus dem Team, aus der Community), ein Spiel oder eine Szene, um sie
 * auf „Mein FloorTag“ schnell wiederzufinden. Privat: nur der Account selbst liest und schreibt.
 * Gespeichert pro Stern: Schlüssel (z. B. pl:<ID>, game:<Spiel>:<Video>, scene:<Herkunft>), Art, Titel, Zusatz,
 * Link und bei Szenen die Momentaufnahme wie in einer Playlist (Video, Zeiten, Code, Labels, Spiel).
 * Die Seite bereinigt dasselbe (cleanFav in js/favorites.js); ändert sich das Format, beide Stellen ändern.
 * Logik ohne HTTP; Schnittstelle api/favorites.php.
 */

require_once __DIR__ . '/db.php';

const FAVS_MAX = 500;
const FAV_KINDS = ['pl', 'tpl', 'cpl', 'game', 'scene'];
const FAV_ITEM_MAX = 6000; // Bytes JSON der Momentaufnahme einer Szene

final class FtFavError extends RuntimeException {
    public function __construct(string $message, public int $status = 400) { parent::__construct($message); }
}

function ft_fav_str(mixed $v, int $max): string {
    return is_string($v) ? mb_substr(preg_replace('/[\x00-\x1f\x7f]/u', ' ', $v) ?? '', 0, $max) : '';
}

// Stern prüfen und auf die bekannten Felder kürzen; null, wenn er nicht taugt
function ft_fav_clean(mixed $f): ?array {
    if (!is_array($f)) return null;
    $k = $f['k'] ?? null;
    if (!is_string($k) || mb_strlen($k) > 200 || preg_match('/[\x00-\x1f\x7f]/', $k)) return null;
    $kind = strstr($k, ':', true);
    if (!in_array($kind, FAV_KINDS, true) || ($f['t'] ?? null) !== $kind || strlen($k) <= strlen($kind) + 1) return null;
    $href = $f['href'] ?? '';
    // Nur Links auf eigene Seiten, nie javascript: oder fremde Adressen
    if (!is_string($href) || strlen($href) > 600 || !preg_match('#^(\./\?|szenen\.html\?)[^\s"\'<>\\\\]*$#', $href)) return null;
    $out = ['k' => $k, 't' => $kind, 'title' => ft_fav_str($f['title'] ?? '', 160), 'sub' => ft_fav_str($f['sub'] ?? '', 240), 'href' => $href,
        'at' => is_string($f['at'] ?? null) && preg_match('/^\d{4}-\d\d-\d\dT[\d:.]+Z$/', $f['at']) ? $f['at'] : ft_now()];
    if ($kind === 'scene') {
        $item = $f['item'] ?? null;
        if (!is_array($item) || !is_string($item['v'] ?? null) || !preg_match('/^[\w-]{11}$/', $item['v'])) return null;
        $json = json_encode($item, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if ($json === false || strlen($json) > FAV_ITEM_MAX) return null;
        $out['item'] = $item;
    }
    if ($out['title'] === '') return null;
    return $out;
}

function ft_favs_list(PDO $db, int $userId): array {
    $st = $db->prepare('SELECT data_json FROM favorites WHERE user_id = ? ORDER BY created DESC, fkey_hash');
    $st->execute([$userId]);
    return array_values(array_filter(array_map(fn($j) => json_decode($j, true), $st->fetchAll(PDO::FETCH_COLUMN))));
}

// Sterne hinzufügen bzw. ersetzen ($add) und entfernen ($remove, Schlüssel). Ungültige Sterne fallen still weg.
// Gibt die neue Liste zurück; mehr als FAVS_MAX gehen nicht (409, nichts geändert).
function ft_favs_apply(PDO $db, int $userId, array $add, array $remove): array {
    $clean = [];
    foreach (array_slice($add, 0, FAVS_MAX) as $f) { $c = ft_fav_clean($f); if ($c) $clean[$c['k']] = $c; }
    $keys = array_values(array_filter(array_slice($remove, 0, FAVS_MAX), 'is_string'));
    ft_transaction($db, function (PDO $db) use ($userId, $clean, $keys): void {
        $del = $db->prepare('DELETE FROM favorites WHERE user_id = ? AND fkey_hash = ?');
        foreach ($keys as $k) $del->execute([$userId, hash('sha256', $k)]);
        $ins = $db->prepare('INSERT INTO favorites (user_id, fkey_hash, data_json, created) VALUES (?, ?, ?, ?)');
        foreach ($clean as $k => $f) {
            $del->execute([$userId, hash('sha256', $k)]);
            $ins->execute([$userId, hash('sha256', $k), json_encode($f, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $f['at']]);
        }
        $st = $db->prepare('SELECT COUNT(*) FROM favorites WHERE user_id = ?');
        $st->execute([$userId]);
        if ((int) $st->fetchColumn() > FAVS_MAX) throw new FtFavError('Mehr als ' . FAVS_MAX . ' Sterne gehen nicht. Nimm erst ein paar weg.', 409);
    });
    return ft_favs_list($db, $userId);
}
