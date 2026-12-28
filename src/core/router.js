'use strict';
// Asks the home router to let the friend's packets in (UPnP), and asks it what
// this home's address looks like from outside. Talks to nothing but the router.
const dgram = require('node:dgram');
const http = require('node:http');
const os = require('node:os');
const { isPublicIPv4 } = require('./addresses');

const LEASE_S = 3600;
const RENEW_MS = 20 * 60 * 1000;
const NAME = 'Lend a Hand';
const TARGETS = [
  'urn:schemas-upnp-org:device:InternetGatewayDevice:1',
  'urn:schemas-upnp-org:device:InternetGatewayDevice:2',
  'urn:schemas-upnp-org:service:WANIPConnection:1',
  'urn:schemas-upnp-org:service:WANPPPConnection:1',
];

const tagText = (xml, tag) => new RegExp(`<${tag}[^>]*>\\s*([^<]*?)\\s*</${tag}>`, 'i').exec(xml)?.[1];

function request(url, { method = 'GET', headers, body, localAddress, timeout }) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers, localAddress, timeout, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => {
        text += d;
        if (text.length > 500000) req.destroy(new Error('answer too long'));
      });
      res.on('end', () => resolve({ status: res.statusCode, text }));
      res.on('error', reject);
    });
    req.setTimeout(timeout, () => req.destroy(new Error('no answer')));
    req.on('error', reject);
    req.end(body);
  });
}

// Shouts "is there a router?" on one network adapter and collects the answers.
function findRouters(localAddress, { search, timeout }) {
  return new Promise((resolve) => {
    const found = new Set();
    const socket = dgram.createSocket('udp4');
    const finish = () => {
      clearTimeout(timer);
      clearInterval(repeat);
      try { socket.close(); } catch { /* already closed */ }
      resolve([...found]);
    };
    const ask = () => {
      for (const st of TARGETS) {
        socket.send(`M-SEARCH * HTTP/1.1\r\nHOST: ${search.address}:${search.port}\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: ${st}\r\n\r\n`,
          search.port, search.address, () => {});
      }
    };
    const timer = setTimeout(finish, timeout);
    const repeat = setInterval(ask, Math.max(100, timeout / 3));
    let settle;
    socket.on('error', finish);
    socket.on('message', (buf, from) => {
      const where = /^location:\s*(\S+)/im.exec(buf.toString())?.[1];
      try {
        const url = new URL(where);
        // Only ever follow a link back to the device that answered.
        if (url.protocol !== 'http:' || url.hostname !== from.address) return;
        found.add(url.href);
        settle ||= setTimeout(finish, 150);
      } catch { /* not a usable answer */ }
    });
    socket.bind(0, localAddress, () => {
      try { socket.setMulticastInterface(localAddress); } catch { /* not multicast capable */ }
      ask();
    });
  });
}

async function findControl(location, options) {
  const { text } = await request(location, options);
  for (const [service] of text.matchAll(/<service>[\s\S]*?<\/service>/gi)) {
    const type = tagText(service, 'serviceType');
    if (!/:WAN(IP|PPP)Connection:\d$/.test(type || '')) continue;
    const url = new URL(tagText(service, 'controlURL'), location);
    if (url.hostname === new URL(location).hostname) return { url, type };
  }
  return null;
}

async function call(control, action, args, options) {
  const body = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${control.type}">${
    Object.entries(args).map(([k, v]) => `<${k}>${v}</${k}>`).join('')}</u:${action}></s:Body></s:Envelope>`;
  const { status, text } = await request(control.url, {
    ...options,
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      'Content-Length': Buffer.byteLength(body),
      SOAPAction: `"${control.type}#${action}"`,
    },
    body,
  });
  if (status === 200) return text;
  throw Object.assign(new Error(`router said no to ${action}`), { code: Number(tagText(text, 'errorCode')) || status });
}

async function openVia(localAddress, port, options) {
  const locations = await findRouters(localAddress, options);
  const http = { localAddress, timeout: 4000 };
  let best = { status: 'no-router' };
  for (const location of locations) {
    try {
      const control = await findControl(location, http);
      if (!control) continue;
      best = { status: 'refused' };
      const externalIp = tagText(await call(control, 'GetExternalIPAddress', {}, http), 'NewExternalIPAddress') || null;
      best.externalIp = externalIp;
      const map = (externalPort, lease) => call(control, 'AddPortMapping', {
        NewRemoteHost: '', NewExternalPort: externalPort, NewProtocol: 'UDP', NewInternalPort: port,
        NewInternalClient: localAddress, NewEnabled: 1, NewPortMappingDescription: NAME, NewLeaseDuration: lease,
      }, http);
      let externalPort = port, lease = LEASE_S;
      for (let tries = 0; ; tries++) {
        try {
          await map(externalPort, lease);
          break;
        } catch (e) {
          if (tries >= 6) throw e;
          if (e.code === 725 && lease) lease = 0; // "permanent only"
          else if (e.code === 718) externalPort = 49152 + Math.floor(Math.random() * 16000); // taken
          else throw e;
        }
      }
      return {
        status: isPublicIPv4(externalIp) ? 'open' : 'shared-address',
        externalIp,
        externalPort,
        renew: () => map(externalPort, lease),
        remove: () => call(control, 'DeletePortMapping', {
          NewRemoteHost: '', NewExternalPort: externalPort, NewProtocol: 'UDP',
        }, { ...http, timeout: 1500 }),
      };
    } catch { /* try the next one */ }
  }
  return best;
}

const RANK = ['open', 'shared-address', 'refused', 'no-router'];

async function openPort({ port, interfaces = os.networkInterfaces(), timeout = 2500,
  search = { address: '239.255.255.250', port: 1900 } }) {
  const mine = Object.values(interfaces).flat()
    .filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .map((i) => i.address);
  const all = await Promise.all(mine.map((ip) => openVia(ip, port, { search, timeout })));
  const best = all.sort((a, b) => RANK.indexOf(a.status) - RANK.indexOf(b.status))[0] || { status: 'no-router' };
  const mapped = all.filter((d) => d.remove);
  const timer = setInterval(() => mapped.forEach((d) => d.renew().catch(() => {})), RENEW_MS);
  timer.unref();
  return {
    status: best.status,
    externalIp: best.externalIp || null,
    externalPort: best.externalPort || null,
    async close() {
      clearInterval(timer);
      await Promise.all(mapped.map((d) => d.remove().catch(() => {})));
    },
  };
}

module.exports = { openPort };
