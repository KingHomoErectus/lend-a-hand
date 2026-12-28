'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Reliable } = require('../src/core/wire');

// A small repeatable random source, so a failure can be run again.
function dice(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function pair({ loss = 0, copies = 0, shuffle = false, seed = 1 } = {}) {
  const rand = dice(seed);
  let clock = 0;
  const got = { a: [], b: [] };
  let queue = [];
  const wire = (to) => (buf) => {
    for (let n = 0; n < (rand() < copies ? 2 : 1); n++) {
      if (rand() >= loss) queue.push([to, Buffer.from(buf)]);
    }
  };
  const now = () => clock;
  const a = new Reliable({ sendPacket: wire('b'), deliver: (m) => got.a.push(m), now });
  const b = new Reliable({ sendPacket: wire('a'), deliver: (m) => got.b.push(m), now });
  const run = (ms) => {
    for (const end = clock + ms; clock < end; clock += 50) {
      const batch = queue;
      queue = [];
      if (shuffle) batch.sort(() => rand() - 0.5);
      for (const [to, buf] of batch) (to === 'a' ? a : b).receive(buf);
      a.tick();
      b.tick();
    }
  };
  return { a, b, got, run };
}

test('a message arrives, and is not sent forever', () => {
  const p = pair();
  p.a.send({ hi: 'there' });
  p.run(500);
  assert.deepEqual(p.got.b, [{ hi: 'there' }]);
  assert.equal(p.a.waiting, 0);
});

test('lost, repeated and shuffled packets still give each message once, in order', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const p = pair({ loss: 0.3, copies: 0.3, shuffle: true, seed });
    const sent = Array.from({ length: 50 }, (_, i) => ({ i, pad: 'x'.repeat((i * 131) % 4000) }));
    for (const m of sent) p.a.send(m);
    p.b.send({ back: 1 });
    p.run(20000);
    assert.deepEqual(p.got.b, sent, `seed ${seed}`);
    assert.deepEqual(p.got.a, [{ back: 1 }]);
    assert.equal(p.a.waiting, 0);
  }
});

test('garbage and impossible sizes are ignored', () => {
  const p = pair();
  for (const hex of ['', '01', '0100000000', '01000000000005000361', '0100000000000000005b5d', '09ff', '0200']) {
    p.b.receive(Buffer.from(hex, 'hex'));
  }
  p.a.send({ ok: true });
  p.run(500);
  assert.deepEqual(p.got.b, [{ ok: true }]);
});

test('a message far too big is refused by the sender', () => {
  const p = pair();
  assert.throws(() => p.a.send({ big: 'x'.repeat(400000) }));
});
