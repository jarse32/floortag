<?php
/**
 * FloorTag – Passkeys als zweiter Weg zur Anmeldung (neben dem Link per Mail)
 *
 * - Hinzufügen nur angemeldet (also nach einer Anmeldung per Link). Höchstens PASSKEYS_MAX pro Account.
 * - Anmelden ohne Adresse: Der Browser bietet die Passkeys dieser Seite an, auch per QR-Code vom Handy.
 *   Deshalb „auffindbare“ Passkeys (residentKey required) und immer mit Face ID, Fingerabdruck oder Geräte-PIN.
 * - Gespeichert: öffentlicher Schlüssel, Kennung, Name, Zähler, ob abgleichbar, Anlage- und letzte Nutzung.
 *   Biometrie verlässt das Gerät nie. Challenges (5 Minuten, einmal) nur als SHA-256-Hash.
 * - Budget für das Anfordern einer Anmelde-Challenge: PASSKEY_LOGINS_PER_MIN für alle zusammen (keine IP-Adressen).
 * Logik ohne HTTP; Schnittstelle in api/auth.php, Prüfung der Kryptografie in lib/webauthn.php.
 */

require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/webauthn.php';

const PASSKEYS_MAX = 10;
const PASSKEY_CHALLENGE_SEC = 300;
const PASSKEY_LOGINS_PER_MIN = 60;
const PASSKEY_TIMEOUT_MS = 180000;

final class FtPasskeyError extends RuntimeException {
    public function __construct(string $message, public int $status = 400) { parent::__construct($message); }
}

function ft_passkey_rp(): array {
    return wa_rp_from_base(ft_db_setting('FT_BASE_URL', 'FLOORTAG_BASE_URL') ?: 'https://tag.floorballdashboard.app');
}

function ft_passkey_challenge(PDO $db, string $kind, ?int $userId): string {
    $c = ft_random_token(32);
    $db->prepare('DELETE FROM passkey_challenges WHERE expires <= ?')->execute([ft_iso(time())]);
    $db->prepare('INSERT INTO passkey_challenges (challenge_hash, kind, user_id, expires) VALUES (?, ?, ?, ?)')
        ->execute([hash('sha256', $c), $kind, $userId, ft_iso(time() + PASSKEY_CHALLENGE_SEC)]);
    return $c;
}

// Challenge aus clientDataJSON einlösen (einmal). Gibt sie zurück oder wirft.
function ft_passkey_take_challenge(PDO $db, array $resp, string $kind, ?int $userId): string {
    try {
        $c = json_decode(wa_b64u_decode((string) ($resp['clientDataJSON'] ?? '')), true);
    } catch (FtWebAuthnError $e) { $c = null; }
    $challenge = is_array($c) && is_string($c['challenge'] ?? null) ? $c['challenge'] : '';
    if ($challenge === '' || strlen($challenge) > 200) throw new FtPasskeyError('Die Anfrage ist unvollständig.');
    $st = $db->prepare('SELECT kind, user_id, expires FROM passkey_challenges WHERE challenge_hash = ?');
    $st->execute([hash('sha256', $challenge)]);
    $row = $st->fetch();
    $del = $db->prepare('DELETE FROM passkey_challenges WHERE challenge_hash = ?');
    $del->execute([hash('sha256', $challenge)]);
    if (!$row || $del->rowCount() !== 1 || $row['kind'] !== $kind || $row['expires'] <= ft_iso(time())
        || ($userId !== null && (int) $row['user_id'] !== $userId)) {
        throw new FtPasskeyError('Das hat zu lange gedauert. Versuch es noch einmal.');
    }
    return $challenge;
}

// Was die Seite über die eigenen Passkeys erfährt
function ft_passkey_list(PDO $db, int $userId): array {
    $st = $db->prepare('SELECT id, name, backup, created, last_used FROM passkeys WHERE user_id = ? ORDER BY created, id');
    $st->execute([$userId]);
    return array_map(fn($r) => ['id' => (int) $r['id'], 'name' => $r['name'], 'synced' => (bool) $r['backup'],
        'created' => $r['created'], 'last_used' => $r['last_used']], $st->fetchAll());
}

// Optionen für navigator.credentials.create() (Binärwerte base64url, die Seite wandelt sie um)
function ft_passkey_register_options(PDO $db, array $user, array $rp): array {
    $st = $db->prepare('SELECT cred_id, user_handle FROM passkeys WHERE user_id = ?');
    $st->execute([$user['id']]);
    $rows = $st->fetchAll();
    if (count($rows) >= PASSKEYS_MAX) throw new FtPasskeyError('Mehr als ' . PASSKEYS_MAX . ' Passkeys pro Account gehen nicht. Entferne erst einen.', 409);
    // Kennung des Accounts für die Passkeys: zufällig, nicht die Datenbank-ID; für alle Passkeys eines Accounts gleich
    $handle = $rows[0]['user_handle'] ?? wa_b64u_encode(random_bytes(16));
    return [
        'challenge' => ft_passkey_challenge($db, 'reg', $user['id']),
        'rp' => ['id' => $rp['id'], 'name' => 'FloorTag'],
        'user' => ['id' => $handle, 'name' => $user['email'], 'displayName' => $user['email']],
        'pubKeyCredParams' => [['type' => 'public-key', 'alg' => -7], ['type' => 'public-key', 'alg' => -8], ['type' => 'public-key', 'alg' => -257]],
        'authenticatorSelection' => ['residentKey' => 'required', 'requireResidentKey' => true, 'userVerification' => 'required'],
        'attestation' => 'none',
        'excludeCredentials' => array_map(fn($r) => ['type' => 'public-key', 'id' => $r['cred_id']], $rows),
        'timeout' => PASSKEY_TIMEOUT_MS,
    ];
}

// Antwort von navigator.credentials.create() prüfen und speichern. $resp = { id, response: { clientDataJSON, attestationObject } }
function ft_passkey_register(PDO $db, array $user, array $resp, string $handle, string $name, array $rp): array {
    $r = is_array($resp['response'] ?? null) ? $resp['response'] : [];
    $challenge = ft_passkey_take_challenge($db, $r, 'reg', $user['id']);
    try {
        $v = wa_verify_registration($r, $challenge, $rp['origin'], $rp['id']);
    } catch (FtWebAuthnError $e) {
        throw new FtPasskeyError('Der Passkey ließ sich nicht prüfen: ' . $e->getMessage() . '.');
    }
    if (!preg_match('/^[A-Za-z0-9_-]{16,32}$/', $handle)) throw new FtPasskeyError('Die Anfrage ist unvollständig.');
    $st = $db->prepare('SELECT user_handle FROM passkeys WHERE user_id = ? LIMIT 1');
    $st->execute([$user['id']]);
    $known = $st->fetchColumn();
    if ($known !== false && $known !== $handle) throw new FtPasskeyError('Die Anfrage ist unvollständig.');
    $st = $db->prepare('SELECT COUNT(*) FROM passkeys WHERE user_id = ?');
    $st->execute([$user['id']]);
    if ((int) $st->fetchColumn() >= PASSKEYS_MAX) throw new FtPasskeyError('Mehr als ' . PASSKEYS_MAX . ' Passkeys pro Account gehen nicht.', 409);
    $st = $db->prepare('SELECT 1 FROM passkeys WHERE cred_hash = ?');
    $st->execute([hash('sha256', $v['credId'])]);
    if ($st->fetchColumn()) throw new FtPasskeyError('Diesen Passkey gibt es schon.', 409);

    $name = ft_passkey_name($name) ?? wa_provider_name($v['aaguid']) ?? 'Passkey';
    $db->prepare('INSERT INTO passkeys (user_id, cred_hash, cred_id, user_handle, public_key, sign_count, name, backup, created)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        ->execute([$user['id'], hash('sha256', $v['credId']), wa_b64u_encode($v['credId']), $handle,
            json_encode($v['key']), $v['signCount'], $name, $v['backup'] ? 1 : 0, ft_iso(time())]);
    return ft_passkey_list($db, $user['id']);
}

function ft_passkey_name(string $name): ?string {
    $n = trim(preg_replace('/\s+/u', ' ', $name) ?? '');
    if ($n === '') return null;
    return mb_substr($n, 0, 80);
}

// Optionen für navigator.credentials.get() ohne Adresse (der Browser zeigt die Passkeys dieser Seite)
function ft_passkey_login_options(PDO $db, array $rp): array {
    if (!ft_take_budget($db, 'passkey', PASSKEY_LOGINS_PER_MIN)) throw new FtPasskeyError('Gerade melden sich viele an. Versuch es in einer Minute noch einmal.', 429);
    return ['challenge' => ft_passkey_challenge($db, 'login', null), 'rpId' => $rp['id'],
        'userVerification' => 'required', 'allowCredentials' => [], 'timeout' => PASSKEY_TIMEOUT_MS];
}

// Antwort von navigator.credentials.get() prüfen und anmelden. $resp = { id, response: { clientDataJSON, authenticatorData, signature, userHandle } }
// Gibt ['user', 'token', 'expires'] zurück wie ft_login_verify.
function ft_passkey_login(PDO $db, array $resp, array $rp): array {
    $r = is_array($resp['response'] ?? null) ? $resp['response'] : [];
    $challenge = ft_passkey_take_challenge($db, $r, 'login', null);
    try { $credId = wa_b64u_decode((string) ($resp['id'] ?? '')); } catch (FtWebAuthnError $e) { $credId = ''; }
    $unknown = 'Diesen Passkey kennt FloorTag nicht (mehr). Melde dich mit dem Link per Mail an und lege ihn neu an.';
    if ($credId === '') throw new FtPasskeyError($unknown, 401);
    return ft_transaction($db, function (PDO $db) use ($r, $challenge, $credId, $rp, $unknown): array {
        $st = $db->prepare('SELECT p.id, p.user_id, p.user_handle, p.public_key, p.sign_count, u.email, u.created
            FROM passkeys p JOIN users u ON u.id = p.user_id WHERE p.cred_hash = ?' . ft_for_update($db));
        $st->execute([hash('sha256', $credId)]);
        $row = $st->fetch();
        if (!$row) throw new FtPasskeyError($unknown, 401);
        if (isset($r['userHandle']) && $r['userHandle'] !== null && $r['userHandle'] !== '' && $r['userHandle'] !== $row['user_handle']) {
            throw new FtPasskeyError($unknown, 401);
        }
        try {
            $count = wa_verify_assertion($r, $challenge, $rp['origin'], $rp['id'], json_decode($row['public_key'], true) ?: [], (int) $row['sign_count']);
        } catch (FtWebAuthnError $e) {
            throw new FtPasskeyError('Die Anmeldung mit dem Passkey hat nicht geklappt: ' . $e->getMessage() . '.', 401);
        }
        $now = time();
        $db->prepare('UPDATE passkeys SET sign_count = ?, last_used = ? WHERE id = ?')->execute([$count, ft_iso($now), $row['id']]);
        $db->prepare('UPDATE users SET last_login = ? WHERE id = ?')->execute([ft_iso($now), $row['user_id']]);
        $user = ['id' => (int) $row['user_id'], 'email' => $row['email'], 'created' => $row['created']];
        return ['user' => $user] + ft_session_create($db, $user['id'], $now);
    });
}

function ft_passkey_rename(PDO $db, int $userId, int $id, string $name): array {
    $n = ft_passkey_name($name);
    if ($n === null) throw new FtPasskeyError('Bitte einen Namen eingeben.');
    $db->prepare('UPDATE passkeys SET name = ? WHERE id = ? AND user_id = ?')->execute([$n, $id, $userId]);
    return ft_passkey_list($db, $userId);
}

// Entfernen nur am Account; auf dem Gerät bleibt der Passkey, bis man ihn dort löscht (die Seite sagt das).
function ft_passkey_delete(PDO $db, int $userId, int $id): array {
    $db->prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?')->execute([$id, $userId]);
    return ft_passkey_list($db, $userId);
}
