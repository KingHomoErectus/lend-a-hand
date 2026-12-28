'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { InputGate, KEYS } = require('../src/core/input');

function setup({ area = { x: 0, y: 0, width: 1920, height: 1080 }, on = true } = {}) {
  const calls = [];
  const s = { calls, on, area };
  const note = (name) => (...args) => calls.push([name, ...args]);
  s.gate = new InputGate({
    backend: { move: note('move'), button: note('button'), wheel: note('wheel'), key: note('key') },
    area: () => s.area,
    allowed: () => s.on,
  });
  return s;
}

test('nothing gets through unless control is allowed', () => {
  const s = setup({ on: false });
  for (const e of [{ t: 'm', x: 0.5, y: 0.5, s: 1 }, { t: 'b', b: 0, d: true, x: 0.5, y: 0.5, s: 2 },
    { t: 'w', dx: 0, dy: 100, s: 3 }, { t: 'k', c: 'KeyA', d: true }]) s.gate.handle(e);
  assert.deepEqual(s.calls, []);
});

test('the corners of the picture are the corners of the screen', () => {
  const s = setup();
  s.gate.handle({ t: 'm', x: 0, y: 0, s: 1 });
  s.gate.handle({ t: 'm', x: 1, y: 1, s: 2 });
  assert.deepEqual(s.calls, [['move', 0, 0], ['move', 1919, 1079]]);
});

test('a screen to the left of the main one gets the right place', () => {
  const s = setup({ area: { x: -2560, y: -200, width: 2560, height: 1440 } });
  s.gate.handle({ t: 'm', x: 0, y: 0, s: 1 });
  s.gate.handle({ t: 'm', x: 0.5, y: 0.5, s: 2 });
  assert.deepEqual(s.calls, [['move', -2560, -200], ['move', -1280, 520]]);
});

test('a click goes to its own position, then presses', () => {
  const s = setup();
  s.gate.handle({ t: 'b', b: 0, d: true, x: 0.5, y: 0.5, s: 1 });
  s.gate.handle({ t: 'b', b: 0, d: false, x: 0.5, y: 0.5, s: 2 });
  assert.deepEqual(s.calls, [['move', 960, 540], ['button', 0, true], ['move', 960, 540], ['button', 0, false]]);
});

test('a move that arrives late is ignored', () => {
  const s = setup();
  s.gate.handle({ t: 'b', b: 0, d: true, x: 0.5, y: 0.5, s: 5 });
  s.calls.length = 0;
  s.gate.handle({ t: 'm', x: 0.1, y: 0.1, s: 4 });
  assert.deepEqual(s.calls, []);
});

test('nonsense is dropped', () => {
  const s = setup();
  for (const e of [null, 1, 'x', {}, { t: 'z' }, { t: 'm', x: NaN, y: 0, s: 1 }, { t: 'm', x: 2, y: 0, s: 1 },
    { t: 'm', x: -0.1, y: 0, s: 1 }, { t: 'm', x: '0.5', y: 0, s: 1 }, { t: 'b', b: 9, d: true, x: 0, y: 0, s: 1 },
    { t: 'b', b: 0, d: 'yes', x: 0, y: 0, s: 1 }, { t: 'k', c: 'constructor', d: true }, { t: 'k', c: 'Nope', d: true },
    { t: 'k', c: 'KeyA', d: 1 }, { t: 'w', dx: 0, dy: Infinity, s: 1 }, { t: 'm', x: 0, y: 0, s: 'a' }]) s.gate.handle(e);
  assert.deepEqual(s.calls, []);
});

test('scrolling down scrolls down, and small amounts add up', () => {
  const s = setup();
  s.gate.handle({ t: 'w', dx: 0, dy: 100, s: 1 });
  assert.deepEqual(s.calls, [['wheel', 0, -120]]);
  s.calls.length = 0;
  for (let i = 0; i < 10; i++) s.gate.handle({ t: 'w', dx: 0, dy: -0.5, s: 2 + i });
  assert.equal(s.calls.reduce((n, c) => n + c[2], 0), 6);
});

test('a runaway scroll is limited', () => {
  const s = setup();
  s.gate.handle({ t: 'w', dx: 0, dy: 1e9, s: 1 });
  assert.ok(Math.abs(s.calls[0][2]) <= 1200);
});

test('keys go by their place on the keyboard', () => {
  const s = setup();
  s.gate.handle({ t: 'k', c: 'KeyA', d: true });
  s.gate.handle({ t: 'k', c: 'ArrowUp', d: true });
  assert.deepEqual(s.calls, [['key', { scan: 0x1e, ext: false }, true], ['key', { scan: 0x48, ext: true }, true]]);
});

test('every key on a normal keyboard is known', () => {
  const need = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => `Key${c}`)
    .concat([...'0123456789'].map((d) => `Digit${d}`), [...'0123456789'].map((d) => `Numpad${d}`),
      Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
      ['Escape', 'Tab', 'CapsLock', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight',
        'MetaLeft', 'MetaRight', 'ContextMenu', 'Space', 'Enter', 'NumpadEnter', 'Backspace', 'Delete', 'Insert', 'Home',
        'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Minus', 'Equal', 'BracketLeft',
        'BracketRight', 'Backslash', 'Semicolon', 'Quote', 'Backquote', 'Comma', 'Period', 'Slash', 'IntlBackslash',
        'NumLock', 'ScrollLock', 'PrintScreen', 'NumpadAdd', 'NumpadSubtract', 'NumpadMultiply', 'NumpadDivide', 'NumpadDecimal']);
  assert.deepEqual(need.filter((k) => !KEYS.has(k)), []);
  const spots = [...KEYS.values()].map((k) => `${k.scan},${k.ext}`);
  assert.equal(new Set(spots).size, spots.length, 'no two keys share a place');
});

test('releaseAll lifts everything that is held, even once control has ended', () => {
  const s = setup();
  s.gate.handle({ t: 'k', c: 'ControlLeft', d: true });
  s.gate.handle({ t: 'k', c: 'KeyA', d: true });
  s.gate.handle({ t: 'k', c: 'KeyA', d: false });
  s.gate.handle({ t: 'b', b: 2, d: true, x: 0, y: 0, s: 1 });
  s.calls.length = 0;
  s.on = false;
  s.gate.releaseAll();
  assert.deepEqual(s.calls, [['button', 2, false], ['key', KEYS.get('ControlLeft'), false]]);
  s.calls.length = 0;
  s.gate.releaseAll();
  assert.deepEqual(s.calls, []);
});

test('the helper letting go of the window lifts everything', () => {
  const s = setup();
  s.gate.handle({ t: 'k', c: 'ShiftLeft', d: true });
  s.gate.handle({ t: 'u' });
  assert.deepEqual(s.calls.at(-1), ['key', KEYS.get('ShiftLeft'), false]);
});

test('a key-up for something never pressed is not passed on', () => {
  const s = setup();
  s.gate.handle({ t: 'k', c: 'KeyA', d: false });
  s.gate.handle({ t: 'b', b: 0, d: false, x: 0, y: 0, s: 1 });
  assert.deepEqual(s.calls.filter((c) => c[0] !== 'move'), []);
});
