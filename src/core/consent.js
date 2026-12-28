'use strict';
// Who may see or control what, right now. Each PC runs one of these. The PC
// being helped trusts only its own copy: nothing the helper sends can move it
// forward, only allow() and then confirm(), which the person here must press.
const { EventEmitter } = require('node:events');
const { randomBytes } = require('node:crypto');

const MODES = ['view', 'control'];
const isId = (v) => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);

class Session extends EventEmitter {
  constructor({ send, number, askTimeoutMs = 60000 }) {
    super();
    this.send = send;
    this.number = number;
    this.askTimeoutMs = askTimeoutMs;
    this.role = null; // 'helper' or 'host'
    this.active = null; // { id, mode, screen, controlId }
    this.ask = null; // { id, mode, step, number, upgrade, screen }
  }

  get state() {
    const { role, active, ask } = this;
    return {
      role,
      active: active && { id: active.id, mode: active.mode, screen: active.screen },
      ask: ask && { id: ask.id, mode: ask.mode, step: ask.step, number: ask.number, upgrade: ask.upgrade },
    };
  }

  get mayCapture() {
    return this.role === 'host' && !!this.active;
  }

  get mayControl() {
    return this.mayCapture && this.active.mode === 'control';
  }

  // While someone else has the mouse, this PC's own app takes no decisions, so
  // the helper cannot click "Allow" for themselves.
  get locked() {
    return this.mayControl;
  }

  setAsk(ask) {
    clearTimeout(this.timer);
    this.ask = ask;
    if (!ask) return;
    // The helper waits a little longer, so the host's answer normally wins.
    const ms = this.askTimeoutMs + (this.role === 'helper' ? 10000 : 0);
    this.timer = setTimeout(() => (this.role === 'helper' ? this.cancel('timeout') : this.refuse('timeout')), ms);
    this.timer.unref?.();
  }

  clear() {
    this.setAsk(null);
    this.active = null;
    this.role = null;
  }

  // ---- the person helping

  request(mode) {
    if (!MODES.includes(mode) || this.ask) return false;
    const upgrade = this.role === 'helper' && this.active?.mode === 'view' && mode === 'control';
    if (this.role && !upgrade) return false;
    this.role = 'helper';
    this.setAsk({ id: randomBytes(16).toString('hex'), mode, step: 1, number: null, upgrade });
    this.send({ type: 'request', id: this.ask.id, mode });
    this.emit('change');
    return true;
  }

  cancel(reason = 'cancelled') {
    if (this.role !== 'helper' || !this.ask) return;
    const { id } = this.ask;
    this.endAsk();
    this.send({ type: 'cancel', id });
    this.tellRefused(reason);
  }

  // ---- the person being helped

  allow({ screen } = {}) {
    if (this.role !== 'host' || this.ask?.step !== 1) return;
    const salt = randomBytes(8).toString('hex');
    this.ask.step = 2;
    this.ask.screen = screen ?? null;
    this.ask.number = this.number(`${this.ask.id}:${this.ask.mode}:${salt}`);
    this.send({ type: 'number', id: this.ask.id, salt });
    this.emit('change');
  }

  confirm() {
    if (this.role !== 'host' || this.ask?.step !== 2) return;
    const { id, mode, screen, upgrade } = this.ask;
    this.setAsk(null);
    if (upgrade) Object.assign(this.active, { mode, controlId: id });
    else this.active = { id, mode, screen };
    this.send({ type: 'accept', id });
    this.emit(upgrade ? 'mode' : 'started', upgrade ? mode : this.state.active);
    this.emit('change');
  }

  deny() {
    this.refuse('denied');
  }

  refuse(reason) {
    if (this.role !== 'host' || !this.ask) return;
    const { id } = this.ask;
    this.endAsk();
    this.send({ type: 'no', id, reason });
    this.emit('change');
  }

  // ---- either side

  stop(reason = 'stopped') {
    if (!this.role) return;
    const { role, active, ask } = this;
    this.clear();
    if (active) this.send({ type: 'end', id: active.id });
    else this.send(role === 'host' ? { type: 'no', id: ask.id, reason: 'denied' } : { type: 'cancel', id: ask.id });
    if (active || role === 'helper') this.emit('ended', { role, reason });
    this.emit('change');
  }

  linkDown() {
    if (!this.role) return;
    const { role, active } = this;
    this.clear();
    if (active || role === 'helper') this.emit('ended', { role, reason: 'link' });
    this.emit('change');
  }

  signal(data) {
    if (this.active) this.send({ type: 'signal', id: this.active.id, data });
  }

  endAsk() {
    this.setAsk(null);
    if (!this.active) this.role = null;
  }

  tellRefused(reason) {
    if (this.active) this.emit('refused', { reason });
    else this.emit('ended', { role: 'helper', reason });
    this.emit('change');
  }

  // ---- messages from the other PC

  receive(m) {
    if (!m || typeof m !== 'object' || !isId(m.id)) return;
    const mine = this.ask?.id === m.id ? this.ask : null;
    const current = this.active?.id === m.id;
    const { role } = this;
    if (m.type === 'request' && MODES.includes(m.mode)) this.onRequest(m);
    else if (m.type === 'number' && role === 'helper' && mine?.step === 1 && typeof m.salt === 'string') {
      mine.step = 2;
      mine.number = this.number(`${m.id}:${mine.mode}:${m.salt}`);
      this.emit('change');
    } else if (m.type === 'accept' && role === 'helper' && mine?.step === 2) this.onAccept(mine);
    else if (m.type === 'accept' && !this.active) this.send({ type: 'end', id: m.id });
    else if (m.type === 'no' && role === 'helper' && mine) {
      this.endAsk();
      this.tellRefused(['denied', 'timeout', 'busy'].includes(m.reason) ? m.reason : 'denied');
    } else if (m.type === 'cancel' && role === 'host' && mine) {
      this.endAsk();
      this.emit('change');
    } else if (m.type === 'cancel' && role === 'host' && this.active?.controlId === m.id) {
      // They took it back just as we said yes.
      this.active.mode = 'view';
      this.emit('mode', 'view');
      this.emit('change');
    } else if ((m.type === 'end' || (m.type === 'cancel' && role === 'host')) && current) {
      this.clear();
      this.emit('ended', { role, reason: 'other' });
      this.emit('change');
    } else if (m.type === 'signal' && current) this.emit('signal', m.data);
  }

  onRequest({ id, mode }) {
    const upgrade = this.role === 'host' && this.active?.mode === 'view' && mode === 'control';
    if (this.ask || (this.role && !upgrade)) {
      this.send({ type: 'no', id, reason: 'busy' });
      return;
    }
    this.role = 'host';
    this.setAsk({ id, mode, step: 1, number: null, upgrade, screen: null });
    this.emit('change');
  }

  onAccept({ id, mode, upgrade }) {
    this.setAsk(null);
    if (upgrade) this.active.mode = mode;
    else this.active = { id, mode, screen: null };
    this.emit(upgrade ? 'mode' : 'started', upgrade ? mode : this.state.active);
    this.emit('change');
  }
}

module.exports = { Session };
