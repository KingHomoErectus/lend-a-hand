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

class KillKey {
  constructor(onPress) {
    this.onPress = onPress;
    this.armed = null;
  }

  // True if the key is ours and will work.
  arm(accelerator) {
    if (this.armed === accelerator) return true;
    this.disarm();
    let ok = false;
    try {
      ok = globalShortcut.register(accelerator, this.onPress);
    } catch { /* not a key Windows knows */ }
    if (ok) this.armed = accelerator;
    return ok;
  }

  disarm() {
    if (this.armed) globalShortcut.unregister(this.armed);
    this.armed = null;
  }
}

module.exports = { KillKey, isGoodKey, niceKey };
