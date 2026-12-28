'use strict';
const { test, after, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { start, stopAll, pair, until, wait } = require('./apps');

let ann, bo;
const shots = process.env.SHOTS;
const shot = async (page, name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`) });

before(async () => {
  [ann, bo] = await Promise.all([
    start('Ann', { display: 81, port: 47801, size: '1400x900' }),
    start('Bo', { display: 82, port: 47802, size: '1600x900' }),
  ]);
}, { timeout: 40000 });
after(stopAll);
afterEach(() => {
  assert.deepEqual(ann.problems.splice(0), []);
  assert.deepEqual(bo.problems.splice(0), []);
});

async function yes(who) {
  const ask = await who.page('ask');
  await until('yes to come alive', () => ask.locator('#yes').isEnabled());
  await ask.locator('#yes').click();
}

async function begin(mode) {
  await (await ann.page('home')).locator(`#${mode}`).click();
  await yes(bo);
  const ask = await bo.page('ask');
  await until('second step', async () => (await ask.locator('#title').textContent()) === 'Are you sure?');
  await yes(bo);
  const viewer = await ann.page('viewer');
  await until('the picture', () => viewer.evaluate(() => document.getElementById('video').getVideoPlaybackQuality().totalVideoFrames > 2), 12000);
  return viewer;
}

const ended = async () => {
  await Promise.all([ann.gone('viewer'), bo.gone('bar')]);
  await until('both to be free again', async () => await (await ann.page('home')).locator('#ask').isVisible() && await (await bo.page('home')).locator('#ask').isVisible());
};

test('a code pairs them and each sees the other\'s name', async () => {
  await pair(ann, bo);
  assert.equal(await (await ann.page('home')).locator('#friend-name').textContent(), 'Bo');
  assert.equal(await (await bo.page('home')).locator('#friend-name').textContent(), 'Ann');
  await shot(await ann.page('home'), '1-paired');
});

test('view: two confirmations with a matching number, then a live picture and no control', async () => {
  const home = await ann.page('home');
  await home.locator('#view').click();
  const ask = await bo.page('ask');
  await until('question', async () => (await ask.locator('#title').textContent()) === 'Ann wants to view your PC');
  assert.equal(await ask.locator('#yes').isDisabled(), true, 'yes is not live straight away');
  await shot(ask, '2-ask-view');
  await yes(bo);
  await until('second step', async () => (await ask.locator('#title').textContent()) === 'Are you sure?');
  const theirs = await ask.locator('#number').textContent();
  assert.match(theirs, /^\d{4}$/);
  await until('the same number', async () => (await home.locator('#busy-number').textContent()) === theirs);
  await shot(ask, '3-ask-sure');
  await shot(home, '3-asking');
  assert.equal(bo.has('bar'), false, 'nothing is shared yet');
  await yes(bo);
  const viewer = await ann.page('viewer');
  const size = await until('the picture', () => viewer.evaluate(() => {
    const v = document.getElementById('video');
    return v.getVideoPlaybackQuality().totalVideoFrames > 2 && [v.videoWidth, v.videoHeight];
  }), 12000);
  assert.deepEqual(size, [1600, 900]);
  await wait(800);
  await shot(viewer, '4-viewing');
  await shot(await bo.page('bar'), '4-bar');
  bo.clearInput();
  await viewer.locator('#stage').click({ position: { x: 300, y: 300 } });
  await viewer.keyboard.press('a');
  await wait(300);
  assert.deepEqual(bo.input(), [], 'viewing never moves anything');
});

test('asking for control takes both confirmations again, then clicks and keys arrive', async () => {
  const viewer = await ann.page('viewer');
  await viewer.locator('#control').click();
  const ask = await bo.page('ask');
  await until('question', async () => (await ask.locator('#title').textContent()) === 'Ann wants to control your PC');
  await shot(ask, '5-ask-control');
  await yes(bo);
  await until('second step', async () => (await ask.locator('#title').textContent()) === 'Are you sure?');
  await viewer.locator('#stage').click({ position: { x: 300, y: 300 } });
  await wait(200);
  assert.deepEqual(bo.input(), [], 'still nothing before the second yes');
  await yes(bo);
  await until('control', async () => (await viewer.locator('#who').textContent()) === "Controlling Bo's PC");
  await wait(300);
  await shot(viewer, '6-controlling');
  await shot(await bo.page('bar'), '6-bar');
  bo.clearInput();
  const box = await viewer.locator('#stage').boundingBox();
  // The middle of the picture is the middle of their screen.
  await viewer.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await viewer.keyboard.press('KeyA');
  await viewer.mouse.wheel(0, 100);
  await until('input', () => bo.input().some((c) => c[0] === 'wheel'));
  const calls = bo.input();
  const at = calls.findIndex((c) => c[0] === 'button');
  const [, x, y] = calls.slice(0, at).findLast((c) => c[0] === 'move');
  assert.ok(Math.abs(x - 800) <= 1 && Math.abs(y - 450) <= 1, `clicked at ${x},${y}`);
  assert.deepEqual(calls.filter((c) => c[0] === 'button'), [['button', 0, true], ['button', 0, false]]);
  assert.deepEqual(calls.filter((c) => c[0] === 'key'), [['key', { scan: 0x1e, ext: false }, true], ['key', { scan: 0x1e, ext: false }, false]]);
  assert.deepEqual(calls.at(-1), ['wheel', 0, -120]);
});

test('two mouse buttons at once both arrive', async () => {
  const viewer = await ann.page('viewer');
  bo.clearInput();
  await viewer.mouse.down({ button: 'left' });
  await viewer.mouse.down({ button: 'right' });
  await viewer.mouse.up({ button: 'right' });
  await viewer.mouse.up({ button: 'left' });
  await until('all four', () => bo.input().filter((c) => c[0] === 'button').length === 4);
  assert.deepEqual(bo.input().filter((c) => c[0] === 'button').map((c) => c.slice(1)), [[0, true], [2, true], [2, false], [0, false]]);
});

test('while Bo is being controlled, Bo\'s app refuses changes made with the borrowed mouse', async () => {
  const home = await bo.page('home');
  for (const [name, ...args] of [['unpair'], ['copyCode'], ['setKillKey', 'Control+Alt+Z'], ['setAddress', '8.8.8.8'], ['setName', 'x'], ['restartAsAdmin']]) {
    const answer = await home.evaluate(([n, a]) => window.lend.act(n, ...a), [name, args]);
    assert.match(answer?.error || '', /Stop sharing first/, name);
  }
});

test('the stop key on Bo\'s PC ends it at once and lets go of held keys', async () => {
  const viewer = await ann.page('viewer');
  await viewer.keyboard.down('Shift');
  await viewer.mouse.down();
  await until('held', () => bo.input().filter((c) => c[0] === 'button').length === 5);
  bo.clearInput();
  const began = Date.now();
  bo.press('ctrl+alt+q');
  await bo.gone('bar');
  const took = Date.now() - began;
  assert.deepEqual(bo.input(), [['button', 0, false], ['key', { scan: 0x2a, ext: false }, false]]);
  await ended();
  assert.ok(took < 1000, `took ${took} ms`);
  await shot(await ann.page('home'), '7-after');
});

test('the stop key on Ann\'s PC ends it too', async () => {
  await begin('control');
  ann.press('ctrl+alt+q');
  await ended();
});

test('the stop key works even while Shift or the Windows key is held down', async () => {
  // The friend's borrowed keyboard may be what is holding it.
  for (const held of [['shift'], ['super'], ['shift', 'super']]) {
    await begin('view');
    try {
      for (const key of held) bo.x('keydown', key);
      bo.press('ctrl+alt+q');
      await until(`the end, with ${held.join(' and ')} held`, () => !bo.has('bar'), 2000);
    } finally {
      for (const key of held) bo.x('keyup', key);
    }
    await ended();
  }
});

test('the Stop button on the bar ends it', async () => {
  await begin('view');
  await (await bo.page('bar')).locator('#stop').click();
  await ended();
  assert.equal(await (await ann.page('home')).locator('#notice').textContent(), 'Bo stopped it.');
});

test('saying no at either step ends the request and shares nothing', async () => {
  for (const step of [1, 2]) {
    await (await ann.page('home')).locator('#control').click();
    const ask = await bo.page('ask');
    if (step === 2) {
      await yes(bo);
      await until('second step', async () => (await ask.locator('#title').textContent()) === 'Are you sure?');
    }
    await ask.locator('#no').click();
    await bo.gone('ask');
    await until('the answer', async () => (await (await ann.page('home')).locator('#notice').textContent()) === 'Bo said no.');
    assert.equal(bo.has('bar') || ann.has('viewer'), false);
  }
});

test('if another program owns the stop key, sharing is refused until it is changed', async () => {
  await ann.app.evaluate(() => {}); // keep the order clear
  // Something else on Bo's screen takes the key.
  const { spawn } = require('node:child_process');
  const thief = spawn('python3', ['-c', `
import ctypes, time
x = ctypes.CDLL('libX11.so.6'); x.XOpenDisplay.restype = ctypes.c_void_p
x.XDefaultRootWindow.argtypes = [ctypes.c_void_p]; x.XDefaultRootWindow.restype = ctypes.c_ulong
x.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
x.XGrabKey.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_uint, ctypes.c_ulong, ctypes.c_int, ctypes.c_int, ctypes.c_int]
x.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]
d = x.XOpenDisplay(None); x.XGrabKey(d, x.XKeysymToKeycode(d, 0x71), 12, x.XDefaultRootWindow(d), 0, 1, 1); x.XSync(d, 0)
print('ok', flush=True); time.sleep(60)`], { env: { ...process.env, DISPLAY: ':82' } });
  try {
    await new Promise((r) => thief.stdout.once('data', r));
    await (await ann.page('home')).locator('#view').click();
    const ask = await bo.page('ask');
    await until('the warning', () => ask.locator('#problem').isVisible());
    await wait(900);
    assert.equal(await ask.locator('#yes').isDisabled(), true);
    await shot(ask, '8-no-stop-key');
    await ask.evaluate(() => window.lend.act('allow', null));
    await wait(200);
    assert.notEqual(await ask.locator('#title').textContent(), 'Are you sure?');
    await ask.locator('#no').click();
    await bo.gone('ask');
    const home = await bo.page('home');
    await home.locator('#settings summary').click();
    await home.locator('#kill-key').click();
    await home.keyboard.press('Control+Alt+KeyK');
    await until('the new key', async () => (await home.locator('#kill-key').textContent()) === 'Ctrl + Alt + K');
    await begin('view');
    bo.press('ctrl+alt+k');
    await ended();
  } finally {
    thief.kill();
  }
});

test('if Bo\'s app closes while sharing, Ann is told and nothing is left open', async () => {
  await begin('view');
  await bo.app.close();
  await ann.gone('viewer');
  await until('offline', async () => /^Offline/.test(await (await ann.page('home')).locator('#status').textContent()));
});
