'use strict';
// Checks every mouse and keyboard event from the helper before it is used, and
// remembers what is held down so it can always be let go.
const pc = (scan) => ({ scan, ext: false });
const ext = (scan) => ({ scan, ext: true });

// Browser key names to keyboard scan codes, which name a place on the keyboard
// and not a letter.
const KEYS = new Map(Object.entries({
  Escape: pc(0x01), Minus: pc(0x0c), Equal: pc(0x0d), Backspace: pc(0x0e), Tab: pc(0x0f),
  BracketLeft: pc(0x1a), BracketRight: pc(0x1b), Enter: pc(0x1c), ControlLeft: pc(0x1d),
  Semicolon: pc(0x27), Quote: pc(0x28), Backquote: pc(0x29), ShiftLeft: pc(0x2a), Backslash: pc(0x2b),
  Comma: pc(0x33), Period: pc(0x34), Slash: pc(0x35), ShiftRight: pc(0x36), NumpadMultiply: pc(0x37),
  AltLeft: pc(0x38), Space: pc(0x39), CapsLock: pc(0x3a), NumLock: pc(0x45), ScrollLock: pc(0x46),
  Numpad7: pc(0x47), Numpad8: pc(0x48), Numpad9: pc(0x49), NumpadSubtract: pc(0x4a),
  Numpad4: pc(0x4b), Numpad5: pc(0x4c), Numpad6: pc(0x4d), NumpadAdd: pc(0x4e),
  Numpad1: pc(0x4f), Numpad2: pc(0x50), Numpad3: pc(0x51), Numpad0: pc(0x52), NumpadDecimal: pc(0x53),
  IntlBackslash: pc(0x56), F11: pc(0x57), F12: pc(0x58), IntlRo: pc(0x73), IntlYen: pc(0x7d),
  NumpadEnter: ext(0x1c), ControlRight: ext(0x1d), NumpadDivide: ext(0x35), PrintScreen: ext(0x37),
  AltRight: ext(0x38), Home: ext(0x47), ArrowUp: ext(0x48), PageUp: ext(0x49), ArrowLeft: ext(0x4b),
  ArrowRight: ext(0x4d), End: ext(0x4f), ArrowDown: ext(0x50), PageDown: ext(0x51), Insert: ext(0x52),
  Delete: ext(0x53), MetaLeft: ext(0x5b), MetaRight: ext(0x5c), ContextMenu: ext(0x5d),
}));
[...'1234567890'].forEach((d, i) => KEYS.set(`Digit${d}`, pc(0x02 + i)));
[...'QWERTYUIOP'].forEach((c, i) => KEYS.set(`Key${c}`, pc(0x10 + i)));
[...'ASDFGHJKL'].forEach((c, i) => KEYS.set(`Key${c}`, pc(0x1e + i)));
[...'ZXCVBNM'].forEach((c, i) => KEYS.set(`Key${c}`, pc(0x2c + i)));
for (let i = 0; i < 10; i++) KEYS.set(`F${i + 1}`, pc(0x3b + i));

const NOTCH = 1.2; // a browser scroll of 100 is one notch, which Windows calls 120
const MAX_WHEEL = 1200;

const isPart = (v) => typeof v === 'number' && v >= 0 && v <= 1;
const isCount = (v) => Number.isSafeInteger(v) && v >= 0;

class InputGate {
  constructor({ backend, area, allowed }) {
    this.backend = backend;
    this.area = area;
    this.allowed = allowed;
    this.reset();
  }

  reset() {
    this.keys = new Set();
    this.buttons = new Set();
    this.last = -1;
    this.owed = { x: 0, y: 0 };
  }

  handle(e) {
    if (!e || typeof e !== 'object' || !this.allowed()) return;
    if (e.t === 'm' && this.isPlace(e)) {
      if (e.s <= this.last) return; // overtaken by something newer
      this.goTo(e);
    } else if (e.t === 'b' && this.isPlace(e) && [0, 1, 2, 3, 4].includes(e.b) && typeof e.d === 'boolean') {
      this.goTo(e);
      this.press(this.buttons, e.b, e.d, (b, d) => this.backend.button(b, d));
    } else if (e.t === 'w' && Number.isFinite(e.dx) && Number.isFinite(e.dy) && isCount(e.s)) {
      const x = this.scroll('x', e.dx * NOTCH), y = this.scroll('y', -e.dy * NOTCH);
      if (x || y) this.backend.wheel(x, y);
    } else if (e.t === 'k' && KEYS.has(e.c) && typeof e.d === 'boolean') {
      this.press(this.keys, e.c, e.d, (c, d) => this.backend.key(KEYS.get(c), d));
    } else if (e.t === 'u') {
      this.releaseAll();
    }
  }

  isPlace(e) {
    return isPart(e.x) && isPart(e.y) && isCount(e.s);
  }

  goTo({ x, y, s }) {
    this.last = Math.max(this.last, s);
    const a = this.area();
    this.backend.move(a.x + Math.round(x * (a.width - 1)), a.y + Math.round(y * (a.height - 1)));
  }

  press(held, what, down, send) {
    if (!down && !held.has(what)) return;
    if (down) held.add(what);
    else held.delete(what);
    send(what, down);
  }

  scroll(axis, amount) {
    const total = this.owed[axis] + Math.max(-MAX_WHEEL, Math.min(MAX_WHEEL, amount));
    const whole = Math.round(total);
    this.owed[axis] = total - whole;
    return whole || 0;
  }

  // Runs even after control has ended, so nothing stays stuck down.
  releaseAll() {
    for (const b of this.buttons) this.backend.button(b, false);
    for (const k of this.keys) this.backend.key(KEYS.get(k), false);
    this.buttons.clear();
    this.keys.clear();
  }
}

module.exports = { InputGate, KEYS };
