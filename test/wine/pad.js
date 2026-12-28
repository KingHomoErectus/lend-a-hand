'use strict';
// Wine 9 reads a little past the stack that koffi gives a Windows call, which
// real Windows does not do. Unused extra arguments leave it room. Harmless,
// because the 64-bit calling convention ignores them.
// Wine 9 also leaves out the step where Windows turns a key's place (scan code)
// into its letter, so that is done here.
const koffi = require('koffi');

const { load } = koffi;
koffi.load = (name) => {
  const lib = load(name);
  return {
    func(prototype) {
      const none = /\(\s*\)$/.test(prototype);
      const pad = Array.from({ length: 12 }, (_, i) => `int64_t pad${i}`).join(', ');
      const fn = lib.func(prototype.replace(/\)$/, `${none ? '' : ', '}${pad})`));
      return (...args) => {
        if (prototype.includes(' SendInput(')) for (const { u: { ki } } of args[1]) if (ki) ki.wVk = toLetter(ki);
        return fn(...args, ...Array(12).fill(0));
      };
    },
  };
};

const map = koffi.load('user32.dll').func('uint32_t __stdcall MapVirtualKeyW(uint32_t code, uint32_t kind)');
const toLetter = ({ wScan, dwFlags }) => map(wScan | (dwFlags & 1 ? 0xe000 : 0), 3);
