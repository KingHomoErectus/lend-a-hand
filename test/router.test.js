'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const http = require('node:http');
const { once } = require('node:events');
const { openPort } = require('../src/core/router');

const interfaces = { e: [{ family: 'IPv4', address: '127.0.0.1', internal: false }] };

// A pretend home router that speaks just enough UPnP.
async function fakeRouter({ externalIp = '81.2.69.142', fail = () => null, location } = {}) {
  const calls = [];
  const web = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => {
      if (req.url === '/desc.xml') {
        return res.end(`<?xml version="1.0"?><root><device><serviceList>
          <service><serviceType>urn:schemas-upnp-org:service:Layer3Forwarding:1</serviceType><controlURL>/l3</controlURL></service>
          </serviceList><deviceList><device><serviceList><service>
          <serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType>
          <controlURL>/ctl/IPConn</controlURL></service></serviceList></device></deviceList></device></root>`);
      }
      const action = /#(\w+)"?$/.exec(req.headers.soapaction)[1];
      const args = Object.fromEntries([...body.matchAll(/<(New\w+)>([^<]*)</g)].map((m) => [m[1], m[2]]));
      calls.push({ url: req.url, action, args });
      const code = fail(action, args);
      if (code) {
        res.statusCode = 500;
        return res.end(`<s:Envelope><s:Body><s:Fault><detail><UPnPError><errorCode>${code}</errorCode></UPnPError></detail></s:Fault></s:Body></s:Envelope>`);
      }
      res.end(`<s:Envelope><s:Body><u:${action}Response>${action === 'GetExternalIPAddress' ? `<NewExternalIPAddress>${externalIp}</NewExternalIPAddress>` : ''}</u:${action}Response></s:Body></s:Envelope>`);
    });
  }).listen(0, '127.0.0.1');
  await once(web, 'listening');
  const search = dgram.createSocket('udp4');
  search.on('message', (buf, from) => {
    if (!buf.toString().startsWith('M-SEARCH')) return;
    const url = location || `http://127.0.0.1:${web.address().port}/desc.xml`;
    search.send(`HTTP/1.1 200 OK\r\nST: x\r\nLocation: ${url}\r\n\r\n`, from.port, from.address);
  });
  search.bind(0, '127.0.0.1');
  await once(search, 'listening');
  return {
    calls,
    options: { port: 47800, interfaces, search: { address: '127.0.0.1', port: search.address().port }, timeout: 400 },
    close: () => { web.close(); search.close(); },
  };
}

async function withRouter(options, fn) {
  const r = await fakeRouter(options);
  try {
    await fn(r);
  } finally {
    r.close();
  }
}

test('a helpful router opens the port and says what our address is', () => withRouter({}, async (r) => {
  const door = await openPort(r.options);
  assert.equal(door.status, 'open');
  assert.equal(door.externalIp, '81.2.69.142');
  assert.equal(door.externalPort, 47800);
  const { args, url } = r.calls.find((c) => c.action === 'AddPortMapping');
  assert.equal(url, '/ctl/IPConn');
  assert.equal(args.NewProtocol, 'UDP');
  assert.equal(args.NewExternalPort, '47800');
  assert.equal(args.NewInternalPort, '47800');
  assert.equal(args.NewInternalClient, '127.0.0.1');
  assert.ok(Number(args.NewLeaseDuration) > 0, 'the opening closes by itself if the app crashes');
  await door.close();
  assert.equal(r.calls.at(-1).action, 'DeletePortMapping');
}));

test('a router that only does permanent openings still works', () => withRouter({
  fail: (action, args) => (action === 'AddPortMapping' && args.NewLeaseDuration !== '0' ? 725 : null),
}, async (r) => {
  const door = await openPort(r.options);
  assert.equal(door.status, 'open');
  await door.close();
}));

test('if another PC in the house has the port, a different outside port is used', () => withRouter({
  fail: (action, args) => (action === 'AddPortMapping' && args.NewExternalPort === '47800' ? 718 : null),
}, async (r) => {
  const door = await openPort(r.options);
  assert.equal(door.status, 'open');
  assert.notEqual(door.externalPort, 47800);
  await door.close();
}));

test('a router that says no is reported as refused', () => withRouter({
  fail: (action) => (action === 'AddPortMapping' ? 606 : null),
}, async (r) => {
  const door = await openPort(r.options);
  assert.equal(door.status, 'refused');
  await door.close();
}));

test('a router that is itself behind another one is reported as a shared address', () => withRouter({
  externalIp: '100.72.3.4',
}, async (r) => {
  const door = await openPort(r.options);
  assert.equal(door.status, 'shared-address');
  await door.close();
}));

test('an answer pointing somewhere other than the router is ignored', () => withRouter({
  location: 'http://127.0.0.2:9/desc.xml',
}, async (r) => {
  assert.equal((await openPort(r.options)).status, 'no-router');
}));

test('no answer is reported as no router', async () => {
  const door = await openPort({ port: 47800, interfaces, search: { address: '127.0.0.1', port: 9 }, timeout: 200 });
  assert.equal(door.status, 'no-router');
  await door.close();
});
