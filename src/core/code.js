'use strict';
// The connection code one friend sends the other: who I am (public key), a
// one-time secret, and the addresses this PC can be reached at.
const net = require('node:net');
const { createHash } = require('node:crypto');

const PREFIX = 'LEND';
const VERSION = 1;
const MAX_ADDRS = 10;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function toBase32(buf) {
  let out = '', bits = 0, value = 0;
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(value >> bits) & 31];
    }
    value &= (1 << bits) - 1;
  }
  return bits ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}

// Reads until the first character that cannot be part of a code.
function fromBase32(text) {
  const out = [];
  let bits = 0, value = 0;
  for (const ch of text) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) break;
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >> bits) & 255);
    }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}

// '1.2.3.4:5' or '[2001:db8::1]:5'
function parseAddr(text) {
  const m = /^(?:\[([0-9a-fA-F:.]+)\]|([0-9.]+)):(\d{1,5})$/.exec(String(text));
  if (!m) return null;
  const ip = m[1] || m[2], port = Number(m[3]), family = net.isIP(ip);
  if (family !== (m[1] ? 6 : 4) || port < 1 || port > 65535) return null;
  return { ip, port, family };
}

const formatAddr = (ip, port) => (ip.includes(':') ? `[${ip}]:${port}` : `${ip}:${port}`);

function ipv6ToBytes(ip) {
  // The URL parser gives one normal form, with any dotted tail turned to hex.
  const [head, tail] = new URL(`http://[${ip}]/`).hostname.slice(1, -1).split('::');
  const groups = (s) => (s ? s.split(':').map((g) => parseInt(g, 16)) : []);
  const a = groups(head), b = tail === undefined ? [] : groups(tail);
  const all = [...a, ...Array(8 - a.length - b.length).fill(0), ...b];
  return Buffer.from(all.flatMap((g) => [g >> 8, g & 255]));
}

function bytesToIpv6(buf) {
  const groups = Array.from({ length: 8 }, (_, i) => buf.readUInt16BE(i * 2).toString(16));
  return new URL(`http://[${groups.join(':')}]/`).hostname.slice(1, -1);
}

const checksum = (buf) => createHash('sha256').update(buf).digest().subarray(0, 4);

function makeCode({ pub, secret, addrs }) {
  const good = addrs.map(parseAddr).filter(Boolean).slice(0, MAX_ADDRS);
  const body = Buffer.concat([
    Buffer.from([VERSION]), pub, secret, Buffer.from([good.length]),
    ...good.map(({ ip, port, family }) => Buffer.concat([
      Buffer.from([family]),
      family === 4 ? Buffer.from(ip.split('.').map(Number)) : ipv6ToBytes(ip),
      Buffer.from([port >> 8, port & 255]),
    ])),
  ]);
  return PREFIX + toBase32(Buffer.concat([body, checksum(body)]));
}

function decode(buf) {
  let at = 0;
  const take = (n) => {
    if (at + n > buf.length) throw new Error('too short');
    return buf.subarray(at, (at += n));
  };
  try {
    if (take(1)[0] !== VERSION) return null;
    const pub = Buffer.from(take(32)), secret = Buffer.from(take(16)), addrs = [];
    const count = take(1)[0];
    if (count > MAX_ADDRS) return null;
    for (let i = 0; i < count; i++) {
      const family = take(1)[0];
      if (family !== 4 && family !== 6) return null;
      const ip = family === 4 ? take(4).join('.') : bytesToIpv6(take(16));
      addrs.push(formatAddr(ip, take(2).readUInt16BE()));
    }
    const body = buf.subarray(0, at);
    return checksum(body).equals(take(4)) ? { pub, secret, addrs } : null;
  } catch {
    return null;
  }
}

// Forgiving on purpose: people paste codes with quotes, backticks, line breaks
// and "here you go:" around them.
function readCode(text) {
  if (typeof text !== 'string') return null;
  const clean = text.slice(0, 5000).toUpperCase().replace(/[^A-Z0-9]/g, '');
  for (let i = clean.indexOf(PREFIX); i >= 0; i = clean.indexOf(PREFIX, i + 1)) {
    const found = decode(fromBase32(clean.slice(i + PREFIX.length)));
    if (found) return found;
  }
  return null;
}

module.exports = { makeCode, readCode, parseAddr, formatAddr, MAX_ADDRS };
