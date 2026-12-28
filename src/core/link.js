'use strict';
// The direct connection between the two PCs: one UDP port, no servers.
//
// Both sides keep sending "hello" to every address they know for the other.
// Doing it from both ends at once is also what opens most home routers.
//   1 hello  | friend tag (8) | sealed with a key only the two of us can make
//   2 join   | my public key (32) | sealed with that plus the one-time secret
//   3 data   | link tag (4) | counter (6) | sealed with this link's own keys
//   4 media  | WebRTC's packets, which WebRTC has already encrypted
//
// Each side picks a random id and a throwaway key for every link. The link is
// up only once the other side has repeated my id back to me, so an old
// recording can never bring one up, and no clocks are involved.
const dgram = require('node:dgram');
const { EventEmitter } = require('node:events');
const { randomBytes, createHmac } = require('node:crypto');
const c = require('./crypto');
const { Reliable } = require('./wire');
const { parseAddr, formatAddr } = require('./code');

const HELLO = 1, JOIN = 2, DATA = 3, MEDIA = 4;
const PING = 0, BYE = 3; // inside data; 1 and 2 belong to wire.js
const INVITE_MS = 10 * 60 * 1000;
const EAGER_MS = 60 * 1000;
const MAX_ADDRS = 12;
const DEFAULT_TIMING = { hello: 2000, slowHello: 5000, ping: 1000, dead: 6000 };

const unique = (list) => [...new Set(list)];
const isKey = (v, len) => typeof v === 'string' && Buffer.from(v, 'base64url').length === len;
const cleanName = (v) => (typeof v === 'string' ? v.replace(/[\p{C}]/gu, '').trim().slice(0, 40) : '');

class Link extends EventEmitter {
  constructor({ identity, name, port = 47800, getAddrs = () => [], timing, now }) {
    super();
    this.me = identity;
    this.name = name;
    this.port = port;
    this.getAddrs = getAddrs;
    this.timing = { ...DEFAULT_TIMING, ...timing };
    this.now = now || (() => performance.now());
    this.sockets = {};
    this.friend = null;
    this.invite = null;
    this.newRun();
  }

  get online() {
    return !!this.link;
  }

  // ---- starting and stopping

  async start() {
    // The port matters, because a router may be set up for it. If the last copy
    // of the app is still letting go of it, give it a moment.
    for (let tries = 5; ; tries--) {
      try {
        await this.bind(tries ? this.port : 0);
        break;
      } catch (e) {
        if (!tries || (e.code !== 'EADDRINUSE' && e.code !== 'EACCES')) throw e;
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    this.timer = setInterval(() => this.tick(), 50);
  }

  async bind(port) {
    const listen = (type, options) => new Promise((resolve, reject) => {
      const socket = dgram.createSocket({ type, ...options });
      socket.once('error', (e) => {
        socket.close();
        reject(e);
      });
      socket.bind(options.port, () => {
        socket.removeAllListeners('error');
        socket.on('error', () => {});
        socket.on('message', (buf, from) => this.onPacket(buf, from));
        try {
          socket.setRecvBufferSize(1 << 20);
          socket.setSendBufferSize(1 << 20);
        } catch { /* the default size still works */ }
        resolve(socket);
      });
    });
    const v4 = await listen('udp4', { port });
    this.port = v4.address().port;
    this.sockets = { 4: v4 };
    try {
      this.sockets[6] = await listen('udp6', { port: this.port, ipv6Only: true });
    } catch { /* no IPv6 on this PC */ }
  }

  stop() {
    this.goodbye();
    clearInterval(this.timer);
    this.link = null;
    const sockets = Object.values(this.sockets);
    this.sockets = {};
    for (const s of sockets) s.removeAllListeners('message');
    // Closing straight away would throw the goodbye away unsent.
    return new Promise((resolve) => setTimeout(() => {
      for (const s of sockets) s.close();
      resolve();
    }, 40));
  }

  goodbye() {
    if (this.link) for (let i = 0; i < 3; i++) this.sendData(Buffer.from([BYE]));
  }

  // ---- who the friend is

  setFriend(friend) {
    if (this.link) {
      this.goodbye();
      this.goDown();
    }
    this.newRun();
    this.friend = friend && {
      pub: friend.pub,
      name: cleanName(friend.name),
      addrs: unique(friend.addrs || []).filter(parseAddr).slice(0, MAX_ADDRS),
      joinSecret: friend.joinSecret || null,
    };
    if (!this.friend) return;
    const pair = c.pairKey(this.me, friend.pub);
    this.pair = pair;
    this.tag = c.derive(pair, 'tag', undefined, 8);
    this.helloOut = c.derive(pair, 'hello', this.me.pub);
    this.helloIn = c.derive(pair, 'hello', friend.pub);
    this.eagerUntil = this.now() + EAGER_MS;
    this.nextHello = 0;
  }

  // The same friend sent a fresh code: try the new addresses, keep the rest.
  learn({ addrs, joinSecret }) {
    this.friend.addrs = unique([...addrs.filter(parseAddr), ...this.friend.addrs]).slice(0, MAX_ADDRS);
    if (this.link) return;
    this.friend.joinSecret = joinSecret;
    this.eagerUntil = this.now() + EAGER_MS;
    this.nextHello = 0;
  }

  openInvite() {
    this.invite = { secret: randomBytes(16), expires: this.now() + INVITE_MS, usedBy: null };
    return { secret: this.invite.secret, expires: this.invite.expires };
  }

  // ---- hello

  // A fresh random id and throwaway key. Anything recorded before is now useless.
  newRun() {
    this.link = null;
    this.run = { id: randomBytes(16), key: c.createIdentity() };
    this.heard = new Map(); // the friend's run id -> what we would use to talk to it
    this.finished = new Set(); // run ids already replaced by a newer one
  }

  helloBody(theirRun, to) {
    return Buffer.from(JSON.stringify({
      r: this.run.id.toString('base64url'),
      k: this.run.key.pub.toString('base64url'),
      a: theirRun,
      n: this.name,
      p: this.getAddrs().slice(0, MAX_ADDRS),
      y: to,
    }));
  }

  sendHello(to, theirRun = null) {
    const head = Buffer.concat([Buffer.from([HELLO]), this.tag]);
    const body = this.helloBody(theirRun, to);
    this.transmit(Buffer.concat([head, c.seal(this.helloOut, body, head)]), to);
    if (!this.friend.joinSecret) return;
    const joinHead = Buffer.concat([Buffer.from([JOIN]), this.me.pub]);
    const key = c.derive(c.shared(this.me, this.friend.pub), 'join', this.friend.joinSecret);
    this.transmit(Buffer.concat([joinHead, c.seal(key, body, joinHead)]), to);
  }

  onHello(buf, from) {
    if (!this.friend || buf.length < 9 || !buf.subarray(1, 9).equals(this.tag)) return;
    this.readHello(c.open(this.helloIn, buf.subarray(9), buf.subarray(0, 9)), from);
  }

  onJoin(buf, from) {
    const invite = this.invite;
    if (!invite || this.now() > invite.expires || buf.length < 33) return;
    const pub = Buffer.from(buf.subarray(1, 33));
    if (pub.equals(this.me.pub)) return;
    if (invite.usedBy && !invite.usedBy.equals(pub)) return;
    if (this.friend ? !this.friend.pub.equals(pub) : invite.usedBy) return;
    let body;
    try {
      const key = c.derive(c.shared(this.me, pub), 'join', invite.secret);
      body = c.open(key, buf.subarray(33), buf.subarray(0, 33));
    } catch { /* not a real key */ }
    if (!body) return;
    invite.usedBy = pub;
    if (!this.friend) {
      this.setFriend({ pub, name: '', addrs: [from] });
      this.takeNews(JSON.parse(body.toString()), from);
      this.emit('paired', this.friend);
    }
    this.readHello(body, from);
  }

  readHello(body, from) {
    if (!body) return;
    let h;
    try {
      h = JSON.parse(body.toString());
    } catch {
      return;
    }
    if (!isKey(h.r, 16) || !isKey(h.k, 32) || this.finished.has(h.r)) return;
    const them = this.meet(h.r, Buffer.from(h.k, 'base64url'));
    if (!them) return;
    // Repeating my id back is the proof that this is live and not a recording.
    const live = h.a === this.run.id.toString('base64url');
    const isNew = live && this.link !== them;
    if (live) {
      if (isNew) this.goUp(them, from);
      this.alive(from);
      if (this.takeNews(h, from)) this.emit('friend', this.friend);
      if (parseAddr(h.y)) this.emit('seen-as', h.y);
    }
    if (!live || isNew) this.sendHello(from, h.r);
  }

  // Works out the keys this pair of runs would use.
  meet(theirRun, theirKey) {
    if (this.heard.has(theirRun)) return this.heard.get(theirRun);
    let secret;
    try {
      secret = Buffer.concat([c.shared(this.run.key, theirKey), this.pair]);
    } catch {
      return null;
    }
    const salt = c.inOrder(this.run.id, Buffer.from(theirRun, 'base64url'));
    const them = {
      run: theirRun,
      tag: c.derive(secret, 'link tag', salt, 4),
      out: c.derive(secret, `from ${this.me.pub.toString('hex')}`, salt),
      in: c.derive(secret, `from ${this.friend.pub.toString('hex')}`, salt),
      numbers: c.derive(secret, 'numbers', salt),
      sent: 0,
      top: -1,
      seen: new Set(),
    };
    this.heard.set(theirRun, them);
    if (this.heard.size > 8) {
      for (const [run, old] of this.heard) {
        if (old !== this.link && old !== them) {
          this.heard.delete(run);
          break;
        }
      }
    }
    return them;
  }

  takeNews(h, from) {
    const f = this.friend;
    const before = JSON.stringify([f.name, f.addrs, f.joinSecret]);
    f.name = cleanName(h.n) || f.name;
    const told = Array.isArray(h.p) ? h.p.filter((a) => typeof a === 'string' && parseAddr(a)) : [];
    f.addrs = unique([from, ...told, ...f.addrs]).slice(0, MAX_ADDRS);
    if (this.link) f.joinSecret = null;
    return JSON.stringify([f.name, f.addrs, f.joinSecret]) !== before;
  }

  // ---- the link itself

  goUp(them, from) {
    if (this.link) {
      this.finished.add(this.link.run);
      this.link = null;
      this.emit('down');
    }
    this.link = them;
    this.path = { addr: from, at: this.now() };
    this.good = new Set([from]);
    this.lastHeard = this.now();
    this.nextPing = 0;
    this.reliable = new Reliable({
      sendPacket: (buf) => this.sendData(buf),
      deliver: (message) => this.emit('message', message),
      now: this.now,
    });
    this.emit('up');
  }

  goDown() {
    if (!this.link) return;
    this.newRun();
    this.eagerUntil = this.now() + EAGER_MS;
    this.nextHello = 0;
    this.emit('down');
  }

  alive(from) {
    this.lastHeard = this.now();
    this.good.add(from);
    if (this.path.addr === from) this.path.at = this.lastHeard;
    else if (this.lastHeard - this.path.at > this.timing.dead / 2) this.path = { addr: from, at: this.lastHeard };
  }

  sendData(plain) {
    if (!this.link) return;
    const n = this.link.sent++;
    const head = Buffer.alloc(11);
    head[0] = DATA;
    this.link.tag.copy(head, 1);
    head.writeUIntBE(n, 5, 6);
    const nonce = Buffer.alloc(12);
    nonce.writeUIntBE(n, 6, 6);
    this.transmit(Buffer.concat([head, c.sealWith(this.link.out, nonce, plain, head)]), this.path.addr);
  }

  onData(buf, from) {
    if (buf.length < 11 + 16) return;
    const tag = buf.subarray(1, 5);
    const them = this.link?.tag.equals(tag) ? this.link : [...this.heard.values()].find((t) => t.tag.equals(tag));
    if (!them || this.finished.has(them.run)) return;
    const n = buf.readUIntBE(5, 6);
    if (n <= them.top - 1024 || them.seen.has(n)) return;
    const nonce = Buffer.alloc(12);
    nonce.writeUIntBE(n, 6, 6);
    const plain = c.openWith(them.in, nonce, buf.subarray(11), buf.subarray(0, 11));
    if (!plain) return;
    them.seen.add(n);
    if (n > them.top) them.top = n;
    if (them.seen.size > 4096) for (const old of them.seen) if (old <= them.top - 1024) them.seen.delete(old);
    if (this.link !== them) this.goUp(them, from);
    this.alive(from);
    if (plain[0] === BYE) this.goDown();
    else if (plain[0] !== PING) this.reliable.receive(plain);
  }

  send(message) {
    if (this.link) this.reliable.send(message);
  }

  sendMedia(payload) {
    if (this.link) this.transmit(Buffer.concat([Buffer.from([MEDIA]), payload]), this.path.addr);
  }

  // Four digits both people can compare out loud.
  number(text) {
    if (!this.link) return null;
    const mac = createHmac('sha256', this.link.numbers).update(text).digest();
    return String(mac.readUInt32BE() % 10000).padStart(4, '0');
  }

  // ---- packets in and out

  onPacket(buf, { address, port }) {
    const from = formatAddr(address.split('%')[0], port);
    if (buf[0] === MEDIA) {
      if (this.link && this.good.has(from)) this.emit('media', buf.subarray(1));
    } else if (buf[0] === DATA) this.onData(buf, from);
    else if (buf[0] === HELLO) this.onHello(buf, from);
    else if (buf[0] === JOIN) this.onJoin(buf, from);
  }

  transmit(buf, to) {
    const { ip, port, family } = parseAddr(to);
    // An address that cannot be reached is normal here, so errors are ignored.
    this.sockets[family]?.send(buf, port, ip, () => {});
  }

  tick() {
    const now = this.now();
    if (this.link) {
      if (now - this.lastHeard > this.timing.dead) {
        this.goDown();
        return;
      }
      if (now >= this.nextPing) {
        this.nextPing = now + this.timing.ping;
        this.sendData(Buffer.from([PING]));
      }
      this.reliable.tick();
    } else if (this.friend && now >= this.nextHello) {
      this.nextHello = now + (now < this.eagerUntil ? this.timing.hello : this.timing.slowHello);
      for (const addr of this.friend.addrs) this.sendHello(addr);
    }
  }
}

module.exports = { Link, cleanName };
