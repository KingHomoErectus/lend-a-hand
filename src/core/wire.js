'use strict';
// Makes messages reliable over UDP: splits them up, repeats what was lost,
// and hands each one over once, in the order it was sent.
//   piece: 1 | message id (4) | piece number (2) | how many pieces (2) | bytes
//   got it: 2 | message id (4) | piece number (2)
const PIECE = 1;
const GOT = 2;
const SIZE = 1000;
const MAX_PIECES = 256;
const RESEND_MS = 200;
const IN_FLIGHT = 64;
const AHEAD = 1024;

class Reliable {
  constructor({ sendPacket, deliver, now = () => performance.now() }) {
    this.sendPacket = sendPacket;
    this.deliver = deliver;
    this.now = now;
    this.nextOut = 0;
    this.nextIn = 0;
    this.out = new Map(); // 'id:piece' -> { buf, at }
    this.in = new Map(); // id -> { pieces, missing }
  }

  get waiting() {
    return this.out.size;
  }

  send(message) {
    const bytes = Buffer.from(JSON.stringify(message));
    const total = Math.max(1, Math.ceil(bytes.length / SIZE));
    if (total > MAX_PIECES) throw new Error('message too big');
    const id = this.nextOut++;
    for (let i = 0; i < total; i++) {
      const head = Buffer.alloc(9);
      head[0] = PIECE;
      head.writeUInt32BE(id, 1);
      head.writeUInt16BE(i, 5);
      head.writeUInt16BE(total, 7);
      const buf = Buffer.concat([head, bytes.subarray(i * SIZE, (i + 1) * SIZE)]);
      this.out.set(`${id}:${i}`, { buf, at: -Infinity });
    }
    this.tick();
  }

  tick() {
    const now = this.now();
    let n = 0;
    for (const item of this.out.values()) {
      if (n++ >= IN_FLIGHT) break;
      if (now - item.at < RESEND_MS) continue;
      item.at = now;
      this.sendPacket(item.buf);
    }
  }

  receive(buf) {
    if (buf[0] === GOT && buf.length === 7) {
      this.out.delete(`${buf.readUInt32BE(1)}:${buf.readUInt16BE(5)}`);
    } else if (buf[0] === PIECE && buf.length >= 9) {
      this.receivePiece(buf);
    }
  }

  receivePiece(buf) {
    const id = buf.readUInt32BE(1), i = buf.readUInt16BE(5), total = buf.readUInt16BE(7);
    if (total < 1 || total > MAX_PIECES || i >= total || id >= this.nextIn + AHEAD) return;
    if (id >= this.nextIn) {
      let m = this.in.get(id);
      if (!m) this.in.set(id, (m = { pieces: Array(total).fill(null), missing: total }));
      if (m.pieces.length !== total) return;
      if (!m.pieces[i]) {
        m.pieces[i] = Buffer.from(buf.subarray(9));
        m.missing--;
      }
    }
    const got = Buffer.from(buf.subarray(0, 7));
    got[0] = GOT;
    this.sendPacket(got);
    this.handOver();
  }

  handOver() {
    for (let m; (m = this.in.get(this.nextIn)) && m.missing === 0;) {
      this.in.delete(this.nextIn++);
      let message;
      try {
        message = JSON.parse(Buffer.concat(m.pieces).toString());
      } catch {
        continue;
      }
      this.deliver(message);
    }
  }
}

module.exports = { Reliable };
