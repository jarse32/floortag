<?php
/**
 * Gefälschter SMTP-Server für die Tests (ohne Verschlüsselung, FT_SMTP_SECURE=none).
 * Aufruf: php tests/fake-smtp.php <Port> <Ordner>
 * Jede angenommene Nachricht landet als <Ordner>/<n>.eml, dazu <Ordner>/<n>.auth mit Benutzer und Passwort.
 * Empfänger, die mit „fehler@“ beginnen, lehnt er mit 550 ab.
 */

[, $port, $dir] = $argv + [null, '2525', sys_get_temp_dir()];
$server = stream_socket_server("tcp://127.0.0.1:$port", $errno, $errstr);
if (!$server) { fwrite(STDERR, "$errstr\n"); exit(1); }
$n = 0;
while ($c = @stream_socket_accept($server, -1)) {
    $say = fn(string $l) => fwrite($c, $l . "\r\n");
    $say('220 fake-smtp bereit');
    $auth = []; $data = null;
    while (($line = fgets($c)) !== false) {
        $line = rtrim($line, "\r\n");
        if ($data !== null) {
            if ($line === '.') {
                $n++;
                file_put_contents("$dir/$n.eml", $data);
                file_put_contents("$dir/$n.auth", implode("\n", $auth));
                $data = null;
                $say('250 angenommen');
            } else {
                $data .= $line . "\r\n";
            }
            continue;
        }
        $cmd = strtoupper(substr($line, 0, 4));
        if ($cmd === 'EHLO') { $say('250-fake-smtp'); $say('250 AUTH LOGIN'); }
        elseif ($line === 'AUTH LOGIN') {
            $say('334 VXNlcm5hbWU6');
            $auth[] = base64_decode(rtrim((string) fgets($c), "\r\n"));
            $say('334 UGFzc3dvcmQ6');
            $auth[] = base64_decode(rtrim((string) fgets($c), "\r\n"));
            $say('235 ok');
        }
        elseif ($cmd === 'MAIL') $say('250 ok');
        elseif ($cmd === 'RCPT') $say(str_contains(strtolower($line), '<fehler@') ? '550 unbekannt' : '250 ok');
        elseif ($cmd === 'DATA') { $say('354 weiter'); $data = ''; }
        elseif ($cmd === 'QUIT') { $say('221 tschüss'); break; }
        else $say('500 unbekannt');
    }
    fclose($c);
}
