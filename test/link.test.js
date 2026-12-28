'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const { once } = require('node:events');
const { Link } = require('../src/core/link');
const { createIdentity } = require('../src/core/crypto');

const timing = { hello: 60, slowHello: 60, ping: 40, dead: 400 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const open = new Set();

async function make(name, { identity = createIdentity(), port = 0, friend, now } = {}) {
  const link = new Link({
    identity, name, port, timing, now,
    getAddrs: () => [`127.0.0.1:${link.port}`],
  });
  link.identity = identity;
  await link.start();
  open.add(link);
  if (friend) link.setFriend(friend);
  return link;
}

const addr = (link) => `127.0.0.1:${link.port}`;
const saved = (link, extra) => ({ pub: link.identity.pub, name: 'x', addrs: [addr(link)], ...extra });
const both = (event, ...links) => Promise.all(links.map((l) => once(l, event, { signal: AbortSignal.timeout(4000) })));

async function online(nameA = 'Ann', nameB = 'Bo') {
  const a = await make(nameA), b = await make(nameB);
  a.setFriend(saved(b));
  b.setFriend(saved(a));
  await both('up', a, b);
  return [a, b];
}

// Vanish without saying goodbye, like a crash or a pulled cable.
function crash(link) {
  link.transmit = () => {};
  link.stop();
}

test.afterEach(() => {
  for (const l of open) l.stop();
  open.clear();
});

test('a code pairs both sides and both come online with the right names', async () => {
  const a = await make('Ann'), b = await make('Bo');
  const invite = a.openInvite();
  const paired = once(a, 'paired');
  b.setFriend({ pub: a.identity.pub, name: '', addrs: [addr(a)], joinSecret: invite.secret });
  await both('up', a, b);
  const [friend] = await paired;
  assert.deepEqual(friend.pub, b.identity.pub);
  assert.equal(a.friend.name, 'Bo');
  assert.equal(b.friend.name, 'Ann');
  assert.equal(b.friend.joinSecret, null, 'the one-time secret is not kept');
  assert.ok(a.online && b.online);
});

test('a used code cannot pair a second person, even after unpairing', async () => {
  const a = await make('Ann'), b = await make('Bo'), eve = await make('Eve');
  const { secret } = a.openInvite();
  const join = { pub: a.identity.pub, name: '', addrs: [addr(a)], joinSecret: secret };
  b.setFriend(join);
  await both('up', a, b);
  eve.setFriend(join);
  await wait(300);
  assert.equal(eve.online, false);
  assert.equal(a.friend.name, 'Bo');
  a.setFriend(null);
  await wait(300);
  assert.equal(a.friend, null);
});

test('an expired code is refused', async () => {
  let clock = 0;
  const a = await make('Ann', { now: () => clock }), b = await make('Bo');
  const { secret } = a.openInvite();
  clock += 10 * 60 * 1000 + 1;
  b.setFriend({ pub: a.identity.pub, name: '', addrs: [addr(a)], joinSecret: secret });
  await wait(300);
  assert.equal(a.friend, null);
  assert.equal(b.online, false);
});

test('someone already paired cannot be taken over by another person with a live code', async () => {
  const [a] = await online();
  const { secret } = a.openInvite();
  const eve = await make('Eve');
  eve.setFriend({ pub: a.identity.pub, name: '', addrs: [addr(a)], joinSecret: secret });
  await wait(300);
  assert.equal(a.friend.name, 'Bo');
  assert.equal(eve.online, false);
  assert.ok(a.online);
});

test('messages arrive in order, both ways', async () => {
  const [a, b] = await online();
  const got = [];
  b.on('message', (m) => got.push(m.n));
  const reply = once(a, 'message');
  for (let n = 0; n < 20; n++) a.send({ n });
  b.send({ hello: 'back' });
  assert.deepEqual((await reply)[0], { hello: 'back' });
  await wait(200);
  assert.deepEqual(got, Array.from({ length: 20 }, (_, i) => i));
});

test('media passes through unchanged', async () => {
  const [a, b] = await online();
  const packet = Buffer.from(Array.from({ length: 1200 }, (_, i) => i & 255));
  const got = once(b, 'media');
  a.sendMedia(packet);
  assert.deepEqual((await got)[0], packet);
});

test('a stranger can neither send media nor upset the link', async () => {
  const [a, b] = await online();
  const stranger = dgram.createSocket('udp4');
  let media = 0;
  b.on('media', () => media++);
  b.on('down', () => assert.fail('link went down'));
  for (let i = 0; i < 200; i++) {
    const junk = Buffer.alloc(80, i);
    junk[0] = i % 6;
    stranger.send(junk, b.port, '127.0.0.1');
  }
  await wait(600);
  stranger.close();
  assert.equal(media, 0);
  assert.ok(a.online && b.online);
});

for (const [how, leave] of [['closed', (l) => l.stop()], ['crashed', crash]]) test(`recorded packets sent again after the app ${how} and came back change nothing`, async () => {
  // A tap that passes everything through and remembers what it saw.
  const a = await make('Ann'), b1 = await make('Bo');
  const tap = dgram.createSocket('udp4');
  tap.bind(0, '127.0.0.1');
  await once(tap, 'listening');
  const seen = [];
  let bPort = b1.port;
  tap.on('message', (buf, from) => {
    if (from.port !== a.port) seen.push(Buffer.from(buf));
    tap.send(buf, from.port === a.port ? bPort : a.port, '127.0.0.1');
  });
  const via = `127.0.0.1:${tap.address().port}`;
  a.setFriend({ ...saved(b1), addrs: [via] });
  b1.setFriend({ ...saved(a), addrs: [via] });
  await both('up', a, b1);
  const messages = [];
  a.on('message', (m) => messages.push(m));
  b1.send({ only: 'once' });
  await wait(150);
  const recorded = [...seen];
  assert.ok(recorded.some((p) => p[0] === 1) && recorded.some((p) => p[0] === 3));

  // Bo restarts, a new link comes up, and then the old recording is replayed.
  const identity = b1.identity;
  leave(b1);
  const b2 = await make('Bo', { identity });
  bPort = b2.port;
  b2.setFriend({ ...saved(a), addrs: [via] });
  await both('up', a, b2);
  a.on('down', () => assert.fail('a replay took the link down'));
  for (const p of recorded) tap.send(p, a.port, '127.0.0.1');
  await wait(600);
  assert.ok(a.online && b2.online);
  assert.deepEqual(messages, [{ only: 'once' }]);
  tap.close();
});

test('after both restart they find each other again with no code', async () => {
  const [a, b] = await online();
  const fa = a.friend, fb = b.friend, pa = a.port, pb = b.port;
  a.stop();
  b.stop();
  const a2 = await make('Ann', { identity: a.identity, port: pa, friend: fa });
  const b2 = await make('Bo', { identity: b.identity, port: pb, friend: fb });
  await both('up', a2, b2);
});

test('if one address changes, they still reconnect and learn the new one', async () => {
  const [a, b] = await online();
  const friendOfB = b.friend;
  b.stop();
  await once(a, 'down');
  const moved = await make('Bo', { identity: b.identity, friend: friendOfB });
  assert.notEqual(moved.port, b.port);
  await both('up', a, moved);
  assert.ok(a.friend.addrs.includes(addr(moved)));
});

test('a restart of one side gives the other a down and then an up', async () => {
  const [a, b] = await online();
  const events = [];
  a.on('down', () => events.push('down'));
  a.on('up', () => events.push('up'));
  // Drop off without saying goodbye, as in a crash.
  crash(b);
  const b2 = await make('Bo', { identity: b.identity, friend: b.friend });
  await once(b2, 'up');
  await wait(100);
  assert.deepEqual(events, ['down', 'up']);
  const got = once(b2, 'message');
  a.send({ fresh: true });
  assert.deepEqual((await got)[0], { fresh: true });
});

test('silence takes the link down', async () => {
  const [a, b] = await online();
  const started = Date.now();
  crash(b);
  await once(a, 'down');
  assert.equal(a.online, false);
  assert.ok(Date.now() - started < 1500);
});

test('saying goodbye takes the link down at once', async () => {
  const [a, b] = await online();
  const started = Date.now();
  b.stop();
  await once(a, 'down');
  assert.ok(Date.now() - started < 200);
});

test('both sides work out the same four-digit number', async () => {
  const [a, b] = await online();
  assert.match(a.number('q1'), /^\d{4}$/);
  assert.equal(a.number('q1'), b.number('q1'));
  assert.notEqual(
    ['1', '2', '3', '4'].map((q) => a.number(q)).join(),
    ['5', '6', '7', '8'].map((q) => a.number(q)).join(),
  );
});

test('each side is told how the other sees it', async () => {
  const a = await make('Ann'), b = await make('Bo');
  a.setFriend(saved(b));
  const seen = once(a, 'seen-as');
  b.setFriend(saved(a));
  assert.equal((await seen)[0], addr(a));
});

test('if the usual port is taken, another one is used', async () => {
  const a = await make('Ann');
  const b = await make('Bo', { port: a.port });
  assert.notEqual(a.port, b.port);
  assert.ok(b.port > 0);
});

test('a fresh code from the same friend adds addresses without breaking the link', async () => {
  const [a, b] = await online();
  a.on('down', () => assert.fail('link went down'));
  a.learn({ addrs: ['203.0.113.9:47800'], joinSecret: Buffer.alloc(16, 1) });
  await wait(150);
  assert.ok(a.online && b.online);
  assert.ok(a.friend.addrs.includes('203.0.113.9:47800'));
  assert.ok(a.friend.addrs.includes(addr(b)));
});

test('a fresh code from the same friend brings back a link that had lost its address', async () => {
  const a = await make('Ann'), b = await make('Bo');
  a.setFriend({ ...saved(b), addrs: ['127.0.0.1:9'] });
  b.setFriend({ ...saved(a), addrs: ['127.0.0.1:9'] });
  await wait(150);
  assert.equal(a.online, false);
  b.learn({ addrs: [addr(a)], joinSecret: a.openInvite().secret });
  await both('up', a, b);
});
