'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Session } = require('../src/core/consent');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Ann helps, Bo is helped. Messages cross at once unless `hold` is set.
function pair({ askTimeoutMs = 60000 } = {}) {
  const log = [];
  const number = (text) => String([...text].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 10000, 7)).padStart(4, '0');
  const p = { log, hold: null };
  const send = (to) => (m) => {
    const copy = JSON.parse(JSON.stringify(m));
    if (p.hold) p.hold.push([to, copy]);
    else p[to].receive(copy);
  };
  p.release = () => {
    // Replies join the back of the queue, as the real link keeps things in order.
    while (p.hold.length) {
      const [to, m] = p.hold.shift();
      p[to].receive(m);
    }
    p.hold = null;
  };
  p.ann = new Session({ send: send('bo'), number, askTimeoutMs });
  p.bo = new Session({ send: send('ann'), number, askTimeoutMs });
  for (const who of ['ann', 'bo']) {
    p[who].on('started', () => log.push(`${who} started`));
    p[who].on('mode', (m) => log.push(`${who} mode ${m}`));
    p[who].on('ended', ({ reason }) => log.push(`${who} ended ${reason}`));
  }
  return p;
}

function share(p, mode) {
  p.ann.request(mode);
  p.bo.allow({ screen: 'main' });
  p.bo.confirm();
}

test('nothing is shared until the second confirmation', () => {
  const p = pair();
  p.ann.request('control');
  assert.deepEqual([p.bo.mayCapture, p.bo.mayControl, p.bo.state.ask.step], [false, false, 1]);
  p.bo.allow({ screen: 'main' });
  assert.deepEqual([p.bo.mayCapture, p.bo.mayControl, p.bo.state.ask.step], [false, false, 2]);
  assert.deepEqual(p.log, []);
  p.bo.confirm();
  assert.deepEqual([p.bo.mayCapture, p.bo.mayControl], [true, true]);
  assert.equal(p.bo.state.active.screen, 'main');
  assert.deepEqual(p.log.sort(), ['ann started', 'bo started']);
});

test('the second confirmation cannot come before the first', () => {
  const p = pair();
  p.ann.request('view');
  p.bo.confirm();
  assert.equal(p.bo.mayCapture, false);
  assert.equal(p.bo.state.ask.step, 1);
});

test('the helper cannot give consent on the other side\'s behalf', () => {
  const p = pair();
  p.ann.request('control');
  const { id } = p.bo.state.ask;
  for (const type of ['accept', 'number', 'end', 'allow', 'confirm', 'started']) {
    p.bo.receive({ type, id, mode: 'control', salt: 'x' });
    assert.equal(p.bo.mayControl, false, type);
  }
  p.ann.allow({ screen: 'main' });
  p.ann.confirm();
  assert.equal(p.bo.mayCapture, false);
});

test('both people see the same number at the second step, and not before', () => {
  const p = pair();
  p.ann.request('view');
  assert.equal(p.ann.state.ask.number, null);
  p.bo.allow({ screen: 'main' });
  assert.match(p.bo.state.ask.number, /^\d{4}$/);
  assert.equal(p.ann.state.ask.number, p.bo.state.ask.number);
});

test('viewing never allows control', () => {
  const p = pair();
  share(p, 'view');
  assert.deepEqual([p.bo.mayCapture, p.bo.mayControl, p.bo.locked], [true, false, false]);
});

test('going from view to control takes both steps again', () => {
  const p = pair();
  share(p, 'view');
  p.ann.request('control');
  assert.equal(p.bo.state.ask.upgrade, true);
  p.bo.allow({});
  assert.equal(p.bo.mayControl, false);
  p.bo.confirm();
  assert.equal(p.bo.mayControl, true);
  assert.equal(p.bo.state.active.screen, 'main', 'keeps the screen that was picked');
  assert.ok(p.log.includes('ann mode control') && p.log.includes('bo mode control'));
  assert.equal(p.log.filter((l) => l.includes('started')).length, 2, 'the picture is not restarted');
});

test('saying no to control keeps the view going', () => {
  const p = pair();
  share(p, 'view');
  p.ann.request('control');
  p.bo.deny();
  assert.deepEqual([p.bo.mayCapture, p.bo.mayControl], [true, false]);
  assert.equal(p.ann.state.active.mode, 'view');
  assert.equal(p.ann.state.ask, null);
});

test('saying no ends the request on both sides', () => {
  for (const step of [1, 2]) {
    const p = pair();
    p.ann.request('view');
    if (step === 2) p.bo.allow({ screen: 'main' });
    p.bo.deny();
    assert.deepEqual(p.log, ['ann ended denied']);
    assert.equal(p.ann.state.role, null);
    assert.equal(p.bo.state.role, null);
  }
});

test('an unanswered request turns into a no', async () => {
  const p = pair({ askTimeoutMs: 40 });
  p.ann.request('control');
  p.bo.allow({ screen: 'main' });
  await wait(80);
  assert.deepEqual(p.log, ['ann ended timeout']);
  p.bo.confirm();
  assert.equal(p.bo.mayControl, false);
});

test('the time limit does not cut off a session that was accepted', async () => {
  const p = pair({ askTimeoutMs: 40 });
  share(p, 'view');
  await wait(80);
  assert.equal(p.bo.mayCapture, true);
});

test('the helper can take a request back', () => {
  const p = pair();
  p.ann.request('view');
  p.ann.cancel();
  assert.equal(p.bo.state.ask, null);
  p.bo.allow({ screen: 'main' });
  p.bo.confirm();
  assert.equal(p.bo.mayCapture, false);
});

test('a yes that crosses with a take-back does not start anything', () => {
  const p = pair();
  p.ann.request('view');
  p.bo.allow({ screen: 'main' });
  p.hold = [];
  p.bo.confirm();
  p.ann.cancel();
  p.release();
  assert.equal(p.bo.mayCapture, false);
  assert.equal(p.ann.state.role, null);
  assert.equal(p.bo.state.role, null);
});

test('if both ask at the same moment, both are told and nothing sticks', () => {
  const p = pair();
  p.hold = [];
  p.ann.request('view');
  p.bo.request('view');
  p.release();
  assert.deepEqual(p.log.sort(), ['ann ended busy', 'bo ended busy']);
  p.ann.request('view');
  assert.equal(p.bo.state.ask.step, 1);
});

test('stop has already taken control away by the time anyone hears about it', () => {
  for (const who of ['ann', 'bo']) {
    const p = pair();
    share(p, 'control');
    let during;
    p.bo.on('ended', () => (during = [p.bo.mayControl, p.bo.mayCapture]));
    p[who].stop('stopped');
    assert.deepEqual(during, [false, false]);
    assert.equal(p.ann.state.role, null);
    assert.equal(p.bo.state.role, null);
    assert.equal(p.log.filter((l) => l.includes('ended')).length, 2);
  }
});

test('stop during the popup refuses the request', () => {
  const p = pair();
  p.ann.request('control');
  p.bo.allow({ screen: 'main' });
  p.bo.stop('stopped');
  p.bo.confirm();
  assert.equal(p.bo.mayControl, false);
  assert.equal(p.ann.state.role, null);
});

test('a dropped link ends it on this side with no message needed', () => {
  const p = pair();
  share(p, 'control');
  p.hold = [];
  p.bo.linkDown();
  assert.equal(p.bo.mayControl, false);
  assert.ok(p.log.includes('bo ended link'));
  assert.equal(p.hold.length, 0);
});

test('only the PC being controlled is locked', () => {
  const p = pair();
  assert.equal(p.bo.locked, false);
  share(p, 'control');
  assert.equal(p.bo.locked, true);
  assert.equal(p.ann.locked, false);
  p.bo.stop('stopped');
  assert.equal(p.bo.locked, false);
});

test('picture set-up messages pass only while sharing', () => {
  const p = pair();
  const got = [];
  p.ann.on('signal', (d) => got.push(d));
  p.bo.signal({ sdp: 'too early' });
  p.ann.receive({ type: 'signal', id: 'made-up', data: { sdp: 'stray' } });
  share(p, 'view');
  p.bo.signal({ sdp: 'offer' });
  assert.deepEqual(got, [{ sdp: 'offer' }]);
});

test('nonsense messages are ignored', () => {
  const p = pair();
  for (const m of [null, 5, 'x', {}, { type: 'request' }, { type: 'request', id: 5, mode: 'view' },
    { type: 'request', id: 'a'.repeat(32), mode: 'everything' }, { type: 'accept', id: 'a' }]) p.bo.receive(m);
  assert.deepEqual(p.bo.state, { role: null, active: null, ask: null });
});
