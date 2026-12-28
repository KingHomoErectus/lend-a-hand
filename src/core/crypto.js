'use strict';
// Keys and encryption. Everything here is standard: X25519 key agreement,
// HKDF-SHA256 to turn shared secrets into keys, AES-256-GCM to seal messages.
const crypto = require('node:crypto');

const b64u = (buf) => Buffer.from(buf).toString('base64url');

function createIdentity() {
  const jwk = crypto.generateKeyPairSync('x25519').privateKey.export({ format: 'jwk' });
  return { pub: Buffer.from(jwk.x, 'base64url'), priv: Buffer.from(jwk.d, 'base64url') };
}

// The raw secret two X25519 keys share. Throws if the other key is nonsense.
function shared(me, theirPub) {
  const secret = crypto.diffieHellman({
    privateKey: crypto.createPrivateKey({
      key: { kty: 'OKP', crv: 'X25519', d: b64u(me.priv), x: b64u(me.pub) },
      format: 'jwk',
    }),
    publicKey: crypto.createPublicKey({
      key: { kty: 'OKP', crv: 'X25519', x: b64u(theirPub) },
      format: 'jwk',
    }),
  });
  if (secret.every((b) => b === 0)) throw new Error('bad public key');
  return secret;
}

function derive(secret, info, salt = Buffer.alloc(0), length = 32) {
  return Buffer.from(crypto.hkdfSync('sha256', secret, salt, `lend-a-hand/1/${info}`, length));
}

// Same bytes whichever side works it out.
const inOrder = (a, b) => Buffer.concat(Buffer.compare(a, b) < 0 ? [a, b] : [b, a]);

function pairKey(me, theirPub) {
  return derive(shared(me, theirPub), 'pair', inOrder(me.pub, theirPub));
}

const NONCE = 12;
const TAG = 16;

function sealWith(key, nonce, plain, aad) {
  const c = crypto.createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG });
  if (aad) c.setAAD(aad);
  return Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
}

function openWith(key, nonce, sealed, aad) {
  if (sealed.length < TAG) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG });
    if (aad) d.setAAD(aad);
    d.setAuthTag(sealed.subarray(sealed.length - TAG));
    return Buffer.concat([d.update(sealed.subarray(0, sealed.length - TAG)), d.final()]);
  } catch {
    return null;
  }
}

function seal(key, plain, aad) {
  const nonce = crypto.randomBytes(NONCE);
  return Buffer.concat([nonce, sealWith(key, nonce, plain, aad)]);
}

function open(key, sealed, aad) {
  if (sealed.length < NONCE + TAG) return null;
  return openWith(key, sealed.subarray(0, NONCE), sealed.subarray(NONCE), aad);
}

module.exports = { createIdentity, shared, derive, inOrder, pairKey, seal, open, sealWith, openWith };
