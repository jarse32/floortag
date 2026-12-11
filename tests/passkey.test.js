// Umwandlung zwischen base64url (Server) und ArrayBuffer (WebAuthn im Browser)
import test from 'node:test';
import assert from 'node:assert/strict';
import { b64uToBuf, bufToB64u } from '../web/js/passkey.js';

test('base64url hin und zurück, ohne Füllzeichen', () => {
  for (const len of [0, 1, 2, 3, 16, 32, 33]) {
    const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 97 + 251) & 255);
    const s = bufToB64u(bytes.buffer);
    assert.doesNotMatch(s, /[+/=]/);
    assert.deepEqual(new Uint8Array(b64uToBuf(s)), bytes);
  }
});

test('base64url wie PHP (wa_b64u_encode)', () => {
  assert.equal(bufToB64u(Uint8Array.from([0xfb, 0xff, 0xfe]).buffer), '-__-');
  assert.deepEqual([...new Uint8Array(b64uToBuf('-__-'))], [0xfb, 0xff, 0xfe]);
});
