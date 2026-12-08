<?php
/**
 * FloorTag – Zustand des Backends, zum Prüfen nach einem Deploy
 *
 * GET api/status.php → { ok: true, database: "ok", schema: 1 }
 *   503 { ok: false, database: "nicht eingerichtet" }, wenn Zugangsdaten fehlen
 *   503 { ok: false, database: "Fehler" }, wenn die Verbindung oder eine Migration scheitert
 *
 * Bringt das Schema dabei auf den neuesten Stand. Gibt keine Details aus (keine Host-, Benutzer- oder
 * Fehlermeldungen der Datenbank); die genaue Ursache steht nur im Fehlerprotokoll des Servers.
 */

require_once __DIR__ . '/lib/db.php';

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

function respond(int $status, array $data): never {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

try {
    $db = ft_db();
    respond(200, ['ok' => true, 'database' => 'ok', 'schema' => ft_schema_version($db)]);
} catch (FtDbNotConfigured $e) {
    respond(503, ['ok' => false, 'database' => 'nicht eingerichtet']);
} catch (Throwable $e) {
    // PDO-Meldungen enthalten kein Passwort, aber ggf. Host und Benutzer: nur ins Serverprotokoll
    error_log('FloorTag status: ' . get_class($e) . ' ' . $e->getMessage());
    respond(503, ['ok' => false, 'database' => 'Fehler']);
}
