<?php
/**
 * FloorTag – Prüfung von Passkeys (WebAuthn) ohne Bibliothek
 *
 * Nur das, was FloorTag braucht:
 * - Registrierung mit Attestation „none“: Das Format der Bescheinigung (attStmt) wird nicht geprüft, wir wollen
 *   ohnehin nicht wissen, von welchem Hersteller der Passkey stammt.
 * - Algorithmen ES256 (-7, Apple, Google, Microsoft, die meisten Sicherheitsschlüssel), RS256 (-257, ältere
 *   Windows-Hello-Geräte) und Ed25519 (-8, falls libsodium da ist).
 * - Geprüft werden Typ, Challenge und Herkunft in clientDataJSON, der Hash der RP-ID, die Flags „anwesend“ und
 *   „verifiziert“ (Face ID, Fingerabdruck oder Geräte-PIN) und die Signatur.
 * Reine Funktionen ohne Datenbank; Speicher und Challenges in lib/passkeys.php.
 */

final class FtWebAuthnError extends RuntimeException {}

const WA_FLAG_UP = 0x01;   // Nutzer anwesend
const WA_FLAG_UV = 0x04;   // Nutzer verifiziert
const WA_FLAG_BE = 0x08;   // Passkey kann abgeglichen werden (z. B. iCloud-Schlüsselbund)
const WA_FLAG_AT = 0x40;   // Daten des neuen Schlüssels folgen
const WA_FLAG_ED = 0x80;   // Erweiterungen folgen

function wa_b64u_encode(string $bin): string { return rtrim(strtr(base64_encode($bin), '+/', '-_'), '='); }
function wa_b64u_decode(string $s): string {
    if (!preg_match('/^[A-Za-z0-9_-]*$/', $s)) throw new FtWebAuthnError('Ungültige Kodierung');
    $bin = base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
    if ($bin === false) throw new FtWebAuthnError('Ungültige Kodierung');
    return $bin;
}

// ===== CBOR (RFC 8949), nur feste Längen =====
// Gibt [Wert, neue Position] zurück. Byte-Strings kommen als ['bytes' => …], damit sie von Text unterscheidbar bleiben.
function wa_cbor_decode(string $buf, int $pos = 0, int $depth = 0): array {
    if ($depth > 16) throw new FtWebAuthnError('CBOR zu tief verschachtelt');
    if ($pos >= strlen($buf)) throw new FtWebAuthnError('CBOR zu kurz');
    $ib = ord($buf[$pos++]);
    $major = $ib >> 5;
    $info = $ib & 0x1f;
    if ($major === 7) {
        return match ($info) {
            20 => [false, $pos], 21 => [true, $pos], 22, 23 => [null, $pos],
            default => throw new FtWebAuthnError('CBOR-Wert wird nicht unterstützt'),
        };
    }
    if ($info < 24) $len = $info;
    elseif ($info <= 27) {
        $n = 1 << ($info - 24);
        if ($pos + $n > strlen($buf)) throw new FtWebAuthnError('CBOR zu kurz');
        $len = 0;
        for ($i = 0; $i < $n; $i++) $len = ($len << 8) | ord($buf[$pos + $i]);
        if ($len < 0) throw new FtWebAuthnError('CBOR-Zahl zu groß');
        $pos += $n;
    } else throw new FtWebAuthnError('CBOR mit unbestimmter Länge wird nicht unterstützt');

    switch ($major) {
        case 0: return [$len, $pos];
        case 1: return [-1 - $len, $pos];
        case 2:
        case 3:
            if ($pos + $len > strlen($buf)) throw new FtWebAuthnError('CBOR zu kurz');
            $s = substr($buf, $pos, $len);
            return [$major === 2 ? ['bytes' => $s] : $s, $pos + $len];
        case 4:
            $out = [];
            for ($i = 0; $i < $len; $i++) { [$v, $pos] = wa_cbor_decode($buf, $pos, $depth + 1); $out[] = $v; }
            return [$out, $pos];
        case 5:
            $out = [];
            for ($i = 0; $i < $len; $i++) {
                [$k, $pos] = wa_cbor_decode($buf, $pos, $depth + 1);
                if (!is_int($k) && !is_string($k)) throw new FtWebAuthnError('CBOR-Schlüssel wird nicht unterstützt');
                [$v, $pos] = wa_cbor_decode($buf, $pos, $depth + 1);
                $out[$k] = $v;
            }
            return [$out, $pos];
        case 6: return wa_cbor_decode($buf, $pos, $depth + 1); // Tag: Inhalt zählt
    }
    throw new FtWebAuthnError('CBOR ungültig');
}
function wa_bytes(mixed $v): ?string { return is_array($v) && isset($v['bytes']) && count($v) === 1 ? $v['bytes'] : null; }

// ===== Öffentlicher Schlüssel (COSE) → PEM =====
function wa_der_len(int $n): string {
    if ($n < 0x80) return chr($n);
    $s = '';
    while ($n > 0) { $s = chr($n & 0xff) . $s; $n >>= 8; }
    return chr(0x80 | strlen($s)) . $s;
}
function wa_der(int $tag, string $content): string { return chr($tag) . wa_der_len(strlen($content)) . $content; }
function wa_der_uint(string $bytes): string {
    $bytes = ltrim($bytes, "\0");
    if ($bytes === '' || ord($bytes[0]) & 0x80) $bytes = "\0" . $bytes;
    return wa_der(0x02, $bytes);
}
function wa_pem(string $der): string { return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END PUBLIC KEY-----\n"; }

// ['alg' => -7|-257|-8, 'pem' => …] (bei Ed25519 'raw' statt 'pem')
function wa_cose_key(array $k): array {
    $kty = $k[1] ?? null; $alg = $k[3] ?? null;
    if ($kty === 2 && $alg === -7) {
        $x = wa_bytes($k[-2] ?? null); $y = wa_bytes($k[-3] ?? null);
        if (($k[-1] ?? null) !== 1 || strlen((string) $x) !== 32 || strlen((string) $y) !== 32) throw new FtWebAuthnError('Schlüssel ES256 ungültig');
        $spki = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . "\x04" . $x . $y;
        return ['alg' => -7, 'pem' => wa_pem($spki)];
    }
    if ($kty === 3 && $alg === -257) {
        $n = wa_bytes($k[-1] ?? null); $e = wa_bytes($k[-2] ?? null);
        if ($n === null || $e === null || strlen($n) < 256) throw new FtWebAuthnError('Schlüssel RS256 ungültig');
        $rsa = wa_der(0x30, wa_der_uint($n) . wa_der_uint($e));
        $algId = wa_der(0x30, hex2bin('06092a864886f70d0101010500'));
        return ['alg' => -257, 'pem' => wa_pem(wa_der(0x30, $algId . wa_der(0x03, "\0" . $rsa)))];
    }
    if ($kty === 1 && $alg === -8 && function_exists('sodium_crypto_sign_verify_detached')) {
        $x = wa_bytes($k[-2] ?? null);
        if (($k[-1] ?? null) !== 6 || strlen((string) $x) !== 32) throw new FtWebAuthnError('Schlüssel Ed25519 ungültig');
        return ['alg' => -8, 'raw' => wa_b64u_encode($x)];
    }
    throw new FtWebAuthnError('Dieser Passkey-Typ wird nicht unterstützt');
}

// Gespeicherten Schlüssel (JSON aus wa_cose_key) gegen eine Signatur prüfen
function wa_verify_signature(array $key, string $data, string $sig): bool {
    if (($key['alg'] ?? null) === -8) {
        $raw = wa_b64u_decode((string) ($key['raw'] ?? ''));
        return strlen($sig) === 64 && sodium_crypto_sign_verify_detached($sig, $data, $raw);
    }
    $pub = openssl_pkey_get_public((string) ($key['pem'] ?? ''));
    if (!$pub) return false;
    return openssl_verify($data, $sig, $pub, OPENSSL_ALGO_SHA256) === 1;
}

// ===== Authenticator-Daten =====
// ['rpIdHash', 'flags', 'signCount', 'aaguid'?, 'credId'?, 'key'?]
function wa_parse_auth_data(string $ad): array {
    if (strlen($ad) < 37) throw new FtWebAuthnError('Authenticator-Daten zu kurz');
    $out = ['rpIdHash' => substr($ad, 0, 32), 'flags' => ord($ad[32]), 'signCount' => unpack('N', substr($ad, 33, 4))[1]];
    if ($out['flags'] & WA_FLAG_AT) {
        if (strlen($ad) < 55) throw new FtWebAuthnError('Authenticator-Daten zu kurz');
        $out['aaguid'] = substr($ad, 37, 16);
        $len = unpack('n', substr($ad, 53, 2))[1];
        if ($len < 16 || $len > 1023 || strlen($ad) < 55 + $len) throw new FtWebAuthnError('Kennung des Passkeys ungültig');
        $out['credId'] = substr($ad, 55, $len);
        [$cose, $pos] = wa_cbor_decode($ad, 55 + $len);
        if (!is_array($cose)) throw new FtWebAuthnError('Schlüssel ungültig');
        $out['key'] = wa_cose_key($cose);
        if (!($out['flags'] & WA_FLAG_ED) && $pos !== strlen($ad)) throw new FtWebAuthnError('Authenticator-Daten zu lang');
    }
    return $out;
}

// clientDataJSON prüfen; gibt den Hash für die Signatur zurück
function wa_check_client_data(string $json, string $type, string $challenge, string $origin): string {
    $c = json_decode($json, true);
    if (!is_array($c)) throw new FtWebAuthnError('clientDataJSON ungültig');
    if (($c['type'] ?? null) !== $type) throw new FtWebAuthnError('Falscher Vorgang');
    if (!is_string($c['challenge'] ?? null) || !hash_equals($challenge, $c['challenge'])) throw new FtWebAuthnError('Challenge passt nicht');
    if (($c['origin'] ?? null) !== $origin) throw new FtWebAuthnError('Herkunft passt nicht');
    if (!empty($c['crossOrigin'])) throw new FtWebAuthnError('Eingebettete Anmeldung wird nicht angenommen');
    return hash('sha256', $json, true);
}
function wa_check_flags(array $ad, string $rpId): void {
    if (!hash_equals(hash('sha256', $rpId, true), $ad['rpIdHash'])) throw new FtWebAuthnError('Passkey gehört zu einer anderen Seite');
    if (!($ad['flags'] & WA_FLAG_UP)) throw new FtWebAuthnError('Nicht bestätigt');
    if (!($ad['flags'] & WA_FLAG_UV)) throw new FtWebAuthnError('Ohne Face ID, Fingerabdruck oder Geräte-PIN bestätigt');
}

// Registrierung prüfen. $resp = { clientDataJSON, attestationObject } (base64url) aus navigator.credentials.create().
// Gibt ['credId' (binär), 'key' (Array), 'signCount', 'aaguid' (Hex), 'backup' (bool)] zurück.
function wa_verify_registration(array $resp, string $challenge, string $origin, string $rpId): array {
    $cdj = wa_b64u_decode((string) ($resp['clientDataJSON'] ?? ''));
    wa_check_client_data($cdj, 'webauthn.create', $challenge, $origin);
    [$att] = wa_cbor_decode(wa_b64u_decode((string) ($resp['attestationObject'] ?? '')));
    $authData = is_array($att) ? wa_bytes($att['authData'] ?? null) : null;
    if ($authData === null) throw new FtWebAuthnError('attestationObject ungültig');
    $ad = wa_parse_auth_data($authData);
    wa_check_flags($ad, $rpId);
    if (!isset($ad['credId'])) throw new FtWebAuthnError('Kein neuer Schlüssel');
    return ['credId' => $ad['credId'], 'key' => $ad['key'], 'signCount' => $ad['signCount'],
        'aaguid' => bin2hex($ad['aaguid']), 'backup' => (bool) ($ad['flags'] & WA_FLAG_BE)];
}

// Anmeldung prüfen. $resp = { clientDataJSON, authenticatorData, signature } (base64url), $key = gespeicherter Schlüssel.
// Gibt den neuen Zähler zurück. Ein Zähler, der nicht wächst, gilt nur dann als Kopie, wenn er überhaupt zählt
// (Passkeys aus dem iCloud-Schlüsselbund melden immer 0).
function wa_verify_assertion(array $resp, string $challenge, string $origin, string $rpId, array $key, int $storedCount): int {
    $cdj = wa_b64u_decode((string) ($resp['clientDataJSON'] ?? ''));
    $hash = wa_check_client_data($cdj, 'webauthn.get', $challenge, $origin);
    $authData = wa_b64u_decode((string) ($resp['authenticatorData'] ?? ''));
    $ad = wa_parse_auth_data($authData);
    wa_check_flags($ad, $rpId);
    if (!wa_verify_signature($key, $authData . $hash, wa_b64u_decode((string) ($resp['signature'] ?? '')))) throw new FtWebAuthnError('Signatur ungültig');
    if ($storedCount > 0 && $ad['signCount'] <= $storedCount) throw new FtWebAuthnError('Zähler des Passkeys ist nicht gewachsen');
    return $ad['signCount'];
}

// RP-ID und Herkunft aus der Basisadresse (FLOORTAG_BASE_URL), z. B. https://tag.floorballdashboard.app
function wa_rp_from_base(string $base): array {
    $u = parse_url($base);
    $host = strtolower((string) ($u['host'] ?? ''));
    $scheme = strtolower((string) ($u['scheme'] ?? 'https'));
    $origin = $scheme . '://' . $host . (isset($u['port']) ? ':' . $u['port'] : '');
    return ['id' => $host, 'origin' => $origin];
}

// Anbieter des Passkeys aus der AAGUID, nur als Vorschlag für den Namen
function wa_provider_name(string $aaguidHex): ?string {
    return [
        'fbfc3007154e4ecc8c0b6e020557d7bd' => 'iCloud-Schlüsselbund',
        'dd4ec289e01d41c9bb8970fa845d4bf2' => 'iCloud-Schlüsselbund',
        'ea9b8d664d011d213ce4b6b48cb575d4' => 'Google Passwortmanager',
        'adce000235bcc60a648b0b25f1f05503' => 'Chrome auf dem Mac',
        '08987058cadc4b81b6e130de50dcbe96' => 'Windows Hello',
        '9ddd1817af5a4672a2b93e3dd95000a9' => 'Windows Hello',
        '6028b017b1d44c02b4b3afcdafc96bb2' => 'Windows Hello',
        'bada5566a7aa401fbd96d3e9f3d4b8b0' => '1Password',
        'd548826e79b4db40a3d811116f7e8349' => 'Bitwarden',
        '531126d6e717415c93203d9aa6981239' => 'Dashlane',
    ][$aaguidHex] ?? null;
}
