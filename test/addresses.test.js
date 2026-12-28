'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { localAddrs, isPublicIPv4 } = require('../src/core/addresses');

const v4 = (address, internal = false) => ({ family: 'IPv4', address, internal });
const v6 = (address, internal = false) => ({ family: 'IPv6', address, internal });

test('lists usable addresses and skips the ones a friend could never reach', () => {
  const list = localAddrs(47800, {
    lo: [v4('127.0.0.1', true), v6('::1', true)],
    Ethernet: [v4('192.168.1.20'), v6('fe80::1'), v6('2001:db8:1::5')],
    'Radmin VPN': [v4('26.10.20.30')],
    Unplugged: [v4('169.254.7.7')],
  });
  assert.deepEqual(list.sort(), ['192.168.1.20:47800', '26.10.20.30:47800', '[2001:db8:1::5]:47800'].sort());
});

test('does not flood the list with throwaway IPv6 addresses', () => {
  const many = Array.from({ length: 12 }, (_, i) => v6(`2001:db8::${i + 1}`));
  assert.equal(localAddrs(1, { e: [...many, v4('10.0.0.2')] }).length, 5);
});

test('knows which IPv4 addresses are reachable from outside', () => {
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '192.169.0.1', '99.64.0.1']) assert.equal(isPublicIPv4(ip), true, ip);
  for (const ip of ['10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.0.1', '100.64.0.1', '100.127.9.9',
    '169.254.1.1', '127.0.0.1', '0.0.0.0', '224.0.0.1', 'nope', '', null]) assert.equal(isPublicIPv4(ip), false, String(ip));
});
