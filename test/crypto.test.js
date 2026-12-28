'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('../src/core/crypto');

test('both sides derive the same pair key, and a third person does not', () => {
  const a = c.createIdentity(), b = c.createIdentity(), x = c.createIdentity();
  assert.equal(a.pub.length, 32);
  assert.equal(a.priv.length, 32);
  const ab = c.pairKey(a, b.pub);
  assert.equal(ab.length, 32);
  assert.deepEqual(ab, c.pairKey(b, a.pub));
  assert.notDeepEqual(ab, c.pairKey(x, b.pub));
});

test('sealed data opens only with the right key, right header and untouched bytes', () => {
  const key = c.derive(Buffer.from('secret'), 'test');
  const aad = Buffer.from('header');
  const box = c.seal(key, Buffer.from('hello'), aad);
  assert.equal(c.open(key, box, aad).toString(), 'hello');
  assert.equal(c.open(key, box, Buffer.from('other')), null);
  assert.equal(c.open(c.derive(Buffer.from('nope'), 'test'), box, aad), null);
  for (const i of [0, 13, box.length - 1]) {
    const bad = Buffer.from(box);
    bad[i] ^= 1;
    assert.equal(c.open(key, bad, aad), null);
  }
  assert.equal(c.open(key, Buffer.alloc(5), aad), null);
});

test('sealing twice never gives the same bytes', () => {
  const key = c.derive(Buffer.from('secret'), 'test');
  assert.notDeepEqual(c.seal(key, Buffer.from('x')), c.seal(key, Buffer.from('x')));
});

test('a nonsense public key is refused instead of giving a weak key', () => {
  assert.throws(() => c.pairKey(c.createIdentity(), Buffer.alloc(32)));
});
