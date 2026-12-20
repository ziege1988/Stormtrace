import test from 'node:test';
import assert from 'node:assert/strict';
import { b64u, encryptPayload, generateVapid, vapidHeader, urgencyFor } from '../src/webpush.js';

const dec = new TextDecoder();
async function hkdf(salt, ikm, info, n) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, n * 8));
}
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const te = (s) => new TextEncoder().encode(s);

test('Web Push: aes128gcm-Verschlüsselung lässt sich wie im Browser entschlüsseln (RFC 8291)', async () => {
  // "Browser": Schlüsselpaar + Auth-Secret
  const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const uaPub = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const sub = { endpoint: 'https://push.example/x', keys: { p256dh: b64u.enc(uaPub), auth: b64u.enc(auth) } };
  const msg = JSON.stringify({ title: '🔴 Unwettergefahr', body: 'Blitze in 8 km · Ankunft ~15 min', priority: 5 });
  const body = await encryptPayload(sub, msg);
  // Kopf zerlegen
  const salt = body.slice(0, 16), rs = new DataView(body.buffer, 16, 4).getUint32(0), idlen = body[20];
  assert.equal(rs, 4096); assert.equal(idlen, 65);
  const asPub = body.slice(21, 21 + idlen), ct = body.slice(21 + idlen);
  const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.privateKey, 256));
  const ikm = await hkdf(auth, ecdh, cat(te('WebPush: info\0'), uaPub, asPub), 32);
  const cek = await hkdf(salt, ikm, te('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te('Content-Encoding: nonce\0'), 12);
  const k = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, k, ct));
  assert.equal(plain[plain.length - 1], 2, 'Endmarke');
  assert.equal(dec.decode(plain.slice(0, -1)), msg);
});

test('Web Push: VAPID-JWT gültig signiert (ES256)', async () => {
  const v = await generateVapid();
  assert.equal(b64u.dec(v.publicKey).length, 65);
  const h = await vapidHeader('https://web.push.apple.com/abc', v, 'https://stormtrace.example', Date.parse('2026-07-15T12:00:00Z'));
  const m = h.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
  assert.ok(m);
  const claims = JSON.parse(dec.decode(b64u.dec(m[2])));
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.sub, 'https://stormtrace.example');
  const pub = await crypto.subtle.importKey('raw', b64u.dec(m[4]), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, b64u.dec(m[3]), te(`${m[1]}.${m[2]}`));
  assert.ok(ok, 'Signatur prüft');
  assert.equal(urgencyFor(5), 'high'); assert.equal(urgencyFor(2), 'low');
});
