'use strict';
const os = require('node:os');
const net = require('node:net');
const { formatAddr } = require('./code');

// This PC's own addresses, including any game VPN such as Radmin or Hamachi.
function localAddrs(port, interfaces = os.networkInterfaces()) {
  const all = Object.values(interfaces).flat().filter((i) => !i.internal);
  const v4 = all.filter((i) => i.family === 'IPv4' && !i.address.startsWith('169.254.'));
  const v6 = all.filter((i) => i.family === 'IPv6' && /^[23f][0-9a-f]{3}:/i.test(i.address) && !/^f[ef]/i.test(i.address));
  return [...v4.slice(0, 6), ...v6.slice(0, 4)].map((i) => formatAddr(i.address, port));
}

function isPublicIPv4(ip) {
  if (net.isIP(String(ip)) !== 4) return false;
  const [a, b] = ip.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128)
    || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168));
}

module.exports = { localAddrs, isPublicIPv4 };
