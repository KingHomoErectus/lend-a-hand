'use strict';
// What the app remembers between runs. The private key is locked with Windows'
// own per-user encryption, so copying the file to another PC is no use.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { safeStorage } = require('electron');
const { createIdentity } = require('../core/crypto');

const hex = (buf) => buf.toString('hex');
const unhex = (s) => Buffer.from(s, 'hex');

class Store {
  constructor(folder) {
    this.file = path.join(folder, 'lend-a-hand.json');
  }

  async load() {
    let saved = {};
    try {
      saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch { /* first run */ }
    this.name = saved.name || os.userInfo().username || 'Me';
    this.killKey = saved.killKey || 'Control+Alt+Q';
    this.address = saved.address || '';
    this.seenAs = saved.seenAs || '';
    try {
      const { result } = await safeStorage.decryptStringAsync(Buffer.from(saved.key, 'base64'));
      this.identity = { pub: unhex(saved.pub), priv: unhex(result) };
      this.key = saved.key;
      this.friend = saved.friend ? { ...saved.friend, pub: unhex(saved.friend.pub), joinSecret: null } : null;
    } catch {
      // No key, or one from another PC: start again with a new one.
      this.identity = createIdentity();
      this.key = (await safeStorage.encryptStringAsync(hex(this.identity.priv))).toString('base64');
      this.friend = null;
      this.save();
    }
  }

  save() {
    const { name, killKey, address, seenAs, key, identity, friend } = this;
    const data = {
      name, killKey, address, seenAs, key, pub: hex(identity.pub),
      // Someone who has never answered yet is not worth remembering.
      friend: friend?.name ? { pub: hex(friend.pub), name: friend.name, addrs: friend.addrs } : null,
    };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.new`, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(`${this.file}.new`, this.file);
  }
}

module.exports = { Store };
