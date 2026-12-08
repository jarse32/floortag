<?php
/**
 * FloorTag – Mails per SMTP verschicken (ohne Bibliotheken)
 *
 * Zugangsdaten (nie im Repo, nie in Logs):
 * - Hosting: FLOORTAG_SMTP_HOST, FLOORTAG_SMTP_PORT, FLOORTAG_SMTP_USER, FLOORTAG_SMTP_PASS, FLOORTAG_MAIL_FROM in api/config.php
 * - lokal und in Tests: Umgebungsvariablen FT_SMTP_HOST, FT_SMTP_PORT, FT_SMTP_USER, FT_SMTP_PASS, FT_MAIL_FROM
 * - Verschlüsselung: Port 465 = SSL von Anfang an, sonst STARTTLS; FT_SMTP_SECURE=none nur für den Fake-Server der Tests.
 *
 * Nur reine Textmails (UTF-8, Base64), ein Empfänger. Fehler als FtMailError ohne Passwort im Text.
 */

require_once __DIR__ . '/db.php'; // config.php und ft_db_setting

final class FtMailNotConfigured extends RuntimeException {}
final class FtMailError extends RuntimeException {}

const SMTP_TIMEOUT = 10;

function ft_mail_config(): array {
    $c = [
        'host' => ft_db_setting('FT_SMTP_HOST', 'FLOORTAG_SMTP_HOST'),
        'port' => (int) (ft_db_setting('FT_SMTP_PORT', 'FLOORTAG_SMTP_PORT') ?: 465),
        'user' => ft_db_setting('FT_SMTP_USER', 'FLOORTAG_SMTP_USER'),
        'pass' => ft_db_setting('FT_SMTP_PASS', 'FLOORTAG_SMTP_PASS', false),
        'from' => ft_db_setting('FT_MAIL_FROM', 'FLOORTAG_MAIL_FROM'),
        'secure' => getenv('FT_SMTP_SECURE') ?: '',
    ];
    if ($c['host'] === '' || $c['from'] === '' || !filter_var($c['from'], FILTER_VALIDATE_EMAIL)) throw new FtMailNotConfigured('Mailversand ist noch nicht eingerichtet');
    if ($c['secure'] === '') $c['secure'] = $c['port'] === 465 ? 'ssl' : 'tls';
    return $c;
}

// Fertige Nachricht mit Kopfzeilen (CRLF), Text als Base64
function ft_mail_message(string $from, string $to, string $subject, string $text, ?int $time = null): string {
    $clean = fn(string $s) => str_replace(["\r", "\n"], '', $s);
    $domain = substr(strrchr($from, '@'), 1);
    $headers = [
        'Date: ' . date('r', $time ?? time()),
        'From: FloorTag <' . $clean($from) . '>',
        'To: <' . $clean($to) . '>',
        'Subject: =?UTF-8?B?' . base64_encode($clean($subject)) . '?=',
        'Message-ID: <' . bin2hex(random_bytes(12)) . '@' . $domain . '>',
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        'Auto-Submitted: auto-generated',
    ];
    $body = rtrim(chunk_split(base64_encode(str_replace("\n", "\r\n", str_replace("\r\n", "\n", $text))), 76, "\r\n"));
    return implode("\r\n", $headers) . "\r\n\r\n" . $body . "\r\n";
}

function ft_send_mail(string $to, string $subject, string $text): void {
    if (!filter_var($to, FILTER_VALIDATE_EMAIL)) throw new FtMailError('Ungültiger Empfänger');
    $c = ft_mail_config();
    $ctx = stream_context_create(['ssl' => ['verify_peer' => true, 'verify_peer_name' => true, 'peer_name' => $c['host']]]);
    $scheme = $c['secure'] === 'ssl' ? 'ssl' : 'tcp';
    $s = @stream_socket_client("$scheme://{$c['host']}:{$c['port']}", $errno, $errstr, SMTP_TIMEOUT, STREAM_CLIENT_CONNECT, $ctx);
    if (!$s) throw new FtMailError("Keine Verbindung zum Mailserver ($errno)");
    stream_set_timeout($s, SMTP_TIMEOUT);
    try {
        $ehlo = 'EHLO ' . (substr(strrchr($c['from'], '@'), 1) ?: 'localhost');
        smtp_expect($s, [220]);
        smtp_cmd($s, $ehlo, [250]);
        if ($c['secure'] === 'tls') {
            smtp_cmd($s, 'STARTTLS', [220]);
            if (!stream_socket_enable_crypto($s, true, STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT | STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT)) throw new FtMailError('STARTTLS fehlgeschlagen');
            smtp_cmd($s, $ehlo, [250]);
        }
        if ($c['user'] !== '') {
            smtp_cmd($s, 'AUTH LOGIN', [334]);
            smtp_cmd($s, base64_encode($c['user']), [334], 'Benutzername');
            smtp_cmd($s, base64_encode($c['pass']), [235], 'Passwort');
        }
        smtp_cmd($s, 'MAIL FROM:<' . $c['from'] . '>', [250]);
        smtp_cmd($s, 'RCPT TO:<' . $to . '>', [250, 251]);
        smtp_cmd($s, 'DATA', [354]);
        // Punkt am Zeilenanfang verdoppeln (kommt bei Base64 nicht vor, aber sicher ist sicher)
        $msg = preg_replace('/^\./m', '..', ft_mail_message($c['from'], $to, $subject, $text));
        smtp_cmd($s, $msg . '.', [250], 'Nachricht');
        @fwrite($s, "QUIT\r\n");
    } finally {
        fclose($s);
    }
}

// Befehl senden und Antwortcode prüfen; $label ersetzt den Befehl in Fehlermeldungen (kein Passwort im Protokoll)
function smtp_cmd($s, string $cmd, array $ok, ?string $label = null): string {
    if (fwrite($s, $cmd . "\r\n") === false) throw new FtMailError('Mailserver nicht mehr erreichbar');
    return smtp_expect($s, $ok, $label ?? strtok($cmd, ' '));
}
function smtp_expect($s, array $ok, string $label = 'Begrüßung'): string {
    $all = '';
    while (($line = fgets($s, 1024)) !== false) {
        $all .= $line;
        if (strlen($line) < 4 || $line[3] !== '-') break; // „250-…“ = weitere Zeilen folgen
    }
    $code = (int) substr($all, 0, 3);
    if (!in_array($code, $ok, true)) throw new FtMailError("SMTP $label: " . ($code ?: 'keine Antwort'));
    return $all;
}
