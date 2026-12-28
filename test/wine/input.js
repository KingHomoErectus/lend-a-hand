'use strict';
// Runs on Windows (or Wine): does the real cursor and keyboard follow orders?
// Moves the mouse and presses keys, so do not run it while using the PC.
const assert = require('node:assert/strict');
if (process.env.WINELOADER) require('./pad'); // see there
const koffi = require('koffi');
const input = require('../../src/main/windows-input');
const { InputGate, KEYS } = require('../../src/core/input');

const user32 = koffi.load('user32.dll');
const POINT = koffi.struct('POINT', { x: 'int32_t', y: 'int32_t' });
const GetCursorPos = user32.func('bool __stdcall GetCursorPos(_Out_ POINT *p)');
const GetAsyncKeyState = user32.func('int16_t __stdcall GetAsyncKeyState(int vk)');
const GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int i)');
const cursor = () => {
  const p = {};
  GetCursorPos(p);
  return [p.x, p.y];
};
const held = (vk) => (GetAsyncKeyState(vk) & 0x8000) !== 0;
const [w, h] = [GetSystemMetrics(0), GetSystemMetrics(1)];
console.log(`screen ${w}x${h}`);

let missed = 0;
for (let i = 0; i < 300; i++) {
  const x = (i * 7919) % w, y = (i * 104729) % h;
  input.move(x, y);
  const [cx, cy] = cursor();
  if (cx !== x || cy !== y) missed++;
}
assert.equal(missed, 0, `${missed} of 300 moves missed the pixel`);
console.log('ok 300 moves land on the exact pixel');

// Windows' own keyboard map agrees with our table.
const MapVirtualKeyW = user32.func('uint32_t __stdcall MapVirtualKeyW(uint32_t code, uint32_t kind)');
const want = { KeyA: 0x41, KeyZ: 0x5a, KeyQ: 0x51, Digit1: 0x31, Digit0: 0x30, Enter: 0x0d, Escape: 0x1b, Space: 0x20, Tab: 0x09,
  Backspace: 0x08, ShiftLeft: 0xa0, ShiftRight: 0xa1, ControlLeft: 0xa2, ControlRight: 0xa3, AltLeft: 0xa4, AltRight: 0xa5,
  MetaLeft: 0x5b, MetaRight: 0x5c, ContextMenu: 0x5d, ArrowUp: 0x26, ArrowDown: 0x28, ArrowLeft: 0x25, ArrowRight: 0x27,
  Home: 0x24, End: 0x23, PageUp: 0x21, PageDown: 0x22, Insert: 0x2d, Delete: 0x2e, F1: 0x70, F10: 0x79, F11: 0x7a, F12: 0x7b,
  Minus: 0xbd, Equal: 0xbb, BracketLeft: 0xdb, BracketRight: 0xdd, Backslash: 0xdc, Semicolon: 0xba, Quote: 0xde, Backquote: 0xc0,
  Comma: 0xbc, Period: 0xbe, Slash: 0xbf, CapsLock: 0x14, NumpadDivide: 0x6f, NumpadMultiply: 0x6a, NumpadSubtract: 0x6d, NumpadAdd: 0x6b, NumpadEnter: 0x0d };
// Wine's own map is incomplete for these four, so they can only be checked on Windows.
if (process.env.WINELOADER) for (const k of ['ControlRight', 'AltRight', 'NumpadDivide', 'NumpadMultiply']) delete want[k];
const wrong = Object.entries(want).filter(([name, vk]) => {
  const { scan, ext } = KEYS.get(name);
  return MapVirtualKeyW(scan | (ext ? 0xe000 : 0), 3) !== vk;
});
assert.deepEqual(wrong, [], 'keys that Windows disagrees about');
console.log(`ok ${Object.keys(want).length} keys are where Windows says they are`);

let on = true;
const gate = new InputGate({ backend: input, area: () => ({ x: 0, y: 0, width: w, height: h }), allowed: () => on });
gate.handle({ t: 'k', c: 'ControlLeft', d: true });
gate.handle({ t: 'k', c: 'KeyA', d: true });
gate.handle({ t: 'k', c: 'ArrowUp', d: true });
gate.handle({ t: 'b', b: 0, d: true, x: 1, y: 1, s: 1 });
assert.deepEqual(cursor(), [w - 1, h - 1]);
assert.deepEqual([0xa2, 0x41, 0x26, 0x01].map(held), [true, true, true, true], 'ctrl, A, up and left button are down');
console.log('ok keys and buttons go down');
on = false;
gate.releaseAll();
assert.deepEqual([0xa2, 0x41, 0x26, 0x01].map(held), [false, false, false, false]);
console.log('ok everything is let go');
on = true;
gate.handle({ t: 'w', dx: 10, dy: 100, s: 2 });
for (const [name] of KEYS) {
  if (/Lock$|PrintScreen|Meta|ContextMenu/.test(name)) continue;
  gate.handle({ t: 'k', c: name, d: true });
  gate.handle({ t: 'k', c: name, d: false });
}
console.log('ok wheel and all other keys go through');
console.log(`front window: ${input.foreground()}, admin: ${input.isAdmin()}`);
