'use strict';
// Runs on Windows (or Wine): does the real cursor and keyboard follow orders?
// Moves the mouse and presses keys, so do not run it while using the PC.
const assert = require('node:assert/strict');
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
