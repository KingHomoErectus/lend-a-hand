'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { makeCode, readCode, parseAddr } = require('../src/core/code');

const sample = () => ({
  pub: randomBytes(32),
  secret: randomBytes(16),
  addrs: ['203.0.113.7:47800', '192.168.1.20:47800', '[2001:db8::1:2]:50123'],
});

test('a code carries the key, the secret and the addresses', () => {
  const s = sample();
  assert.deepEqual(readCode(makeCode(s)), s);
});

test('a code has only letters and digits, so Discord cannot mangle it', () => {
  assert.match(makeCode(sample()), /^LEND[A-Z0-9]+$/);
});

test('a code still works with the mess that comes from copying out of chat', () => {
  const s = sample();
  const code = makeCode(s);
  const wrapped = code.replace(/(.{40})/g, '$1\n');
  for (const text of [`\`${code}\``, '```\n' + code + '\n```', ` "${code}" `, wrapped,
    code.toLowerCase(), `\u200b${code}\u00a0`, `here you go: ${code}`]) {
    assert.deepEqual(readCode(text), s, JSON.stringify(text.slice(0, 30)));
  }
});

test('a damaged or unrelated code is refused', () => {
  const code = makeCode(sample());
  const i = 60;
  const swapped = code.slice(0, i) + (code[i] === 'A' ? 'B' : 'A') + code.slice(i + 1);
  for (const text of [swapped, code.slice(0, -3), 'LEND', '', 'hello there', null, undefined, 42]) {
    assert.equal(readCode(text), null);
  }
});

test('addresses that make no sense are dropped when making a code', () => {
  const s = { ...sample(), addrs: ['nope', '1.2.3.4', '1.2.3.4:0', '1.2.3.4:99999', '1.2.3.4:5'] };
  assert.deepEqual(readCode(makeCode(s)).addrs, ['1.2.3.4:5']);
});

test('parseAddr splits IPv4 and IPv6', () => {
  assert.deepEqual(parseAddr('1.2.3.4:5'), { ip: '1.2.3.4', port: 5, family: 4 });
  assert.deepEqual(parseAddr('[2001:db8::1]:5'), { ip: '2001:db8::1', port: 5, family: 6 });
  assert.equal(parseAddr('evil.example.com:5'), null);
});
