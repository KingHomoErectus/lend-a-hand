'use strict';
// The key that stops everything. It works whichever program is in front.
const { globalShortcut } = require('electron');

const MODS = ['Control', 'Alt', 'Shift'];
const KEY = /^([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|End|Home|Insert|Delete|PageUp|PageDown)$/;

// Two of Ctrl, Alt and Shift plus a key, or a function key on its own or with some.
function isGoodKey(accelerator) {
  if (typeof accelerator !== 'string') return false;
  const parts = accelerator.split('+'), key = parts.pop();
  return KEY.test(key) && parts.every((m, i) => MODS.includes(m) && parts.indexOf(m) === i)
    && (/^F\d/.test(key) || parts.length >= 2);
}

const niceKey = (accelerator) => accelerator.replace('Control', 'Ctrl').replaceAll('+', ' + ');

// The same key with every mix of other modifiers. Windows wants an exact match,
// so without these, a Shift the friend is holding down would block the stop key.
function withExtras(accelerator) {
  const parts = accelerator.split('+'), key = parts.pop();
  let all = [parts];
  for (const extra of [...MODS, 'Super'].filter((m) => !parts.includes(m))) all = all.flatMap((m) => [m, [...m, extra]]);
  return all.slice(1).map((m) => [...m, key].join('+'));
}

class KillKey {
  constructor(onPress) {
    this.onPress = onPress;
    this.armed = null;
    this.extras = [];
  }

  // True if the key is ours and will work.
  arm(accelerator) {
    if (this.armed === accelerator) return true;
    this.disarm();
    let ok = false;
    try {
      ok = globalShortcut.register(accelerator, this.onPress);
    } catch { /* not a key Windows knows */ }
    if (!ok) return false;
    this.armed = accelerator;
    // Another program may own one of these. The key itself still works then.
    this.extras = withExtras(accelerator).filter((extra) => {
      try {
        return globalShortcut.register(extra, this.onPress);
      } catch {
        return false;
      }
    });
    return true;
  }

  disarm() {
    for (const key of [this.armed, ...this.extras]) if (key) globalShortcut.unregister(key);
    this.armed = null;
    this.extras = [];
  }
}

module.exports = { KillKey, isGoodKey, niceKey };
