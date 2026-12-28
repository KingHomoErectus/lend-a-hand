# Lend a Hand Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Windows 10/11 app that lets two paired friends view or control each other's PC, with two confirmations and an instant kill key, using no third-party server.

**Architecture:** Plain Node modules in `src/core` do keys, codes, the UDP link, router setup, consent and input checks, and know nothing about Electron. `src/main` owns windows, consent and input injection. `src/ui` pages show things and run Chromium's WebRTC, whose packets are carried by our link through a loopback relay.

**Tech Stack:** Electron 45, Node's `crypto` and `dgram`, koffi (Win32 calls), electron-builder (NSIS), `node:test`, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-28-lend-a-hand-design.md`

## Global Constraints

- Windows 10 and 11, x64.
- No third-party server: no brokers, STUN or TURN. No outbound traffic except to the paired friend's addresses and the home router.
- UDP port 47800. Kill key default `Control+Alt+Q`.
- Nothing is captured or injected before the second confirmation.
- Codes work once and expire after 10 minutes. Requests time out after 60 seconds.
- Runtime dependency: `koffi` only.
- UI text is plain English, no jargon.

## Review Focus

1. A code copied from Discord with backticks, quotes, spaces or line breaks still works. (Task 1)
2. Lost, repeated or reordered packets still give each message once, in order. (Task 2)
3. One friend's internet address changed since last time: they still reconnect without a new code. (Task 2)
4. The kill key is pressed while the helper holds Ctrl or a mouse button: everything is released. (Task 5)
5. Second monitor to the left of the main one, or 150% scaling: clicks land in the right place. (Task 5)

---

### Task 1: Keys and connection codes

**Files:** Create `package.json`, `src/core/crypto.js`, `src/core/code.js`. Test `test/crypto.test.js`, `test/code.test.js`.

**Interfaces (produces):**
- `createIdentity() -> {pub: Buffer(32), priv: Buffer(32)}`, `shared(priv, pub) -> Buffer`
- `derive(secret, info, salt?, len=32) -> Buffer`, `pairKey(me, theirPub) -> Buffer`
- `seal(key, plain, aad) -> Buffer`, `open(key, sealed, aad) -> Buffer | null` (AES-256-GCM, random nonce)
- `makeCode({pub, secret, addrs: string[]}) -> string`, `readCode(text) -> {pub, secret, addrs} | null`; addrs are `1.2.3.4:47800` / `[2001:db8::1]:47800`

- [ ] Failing tests: both sides derive the same pair key; a changed byte or wrong aad makes `open` return null; a code round-trips; ``"` `` , quotes, spaces and newlines around or inside a code are ignored; one changed character gives null; a code uses only letters and digits
- [ ] Implement, tests pass, commit

### Task 2: The link

**Files:** Create `src/core/wire.js`, `src/core/link.js`. Test `test/wire.test.js`, `test/link.test.js`.

**Interfaces (produces):**
- `new Reliable({sendPacket(buf), deliver(obj), now})` with `.send(obj)`, `.receive(buf)`, `.tick()`
- `new Link({identity, name, port, getAddrs(): string[]})`, an EventEmitter: `start()`, `stop()`, `setFriend({pub, name, addrs, joinSecret?} | null)`, `openInvite() -> {secret, expires}`, `send(obj)`, `sendMedia(buf)`, `number(text) -> 4 digits`, `.online`, `.port`
- Events: `paired(friend)`, `friend(friend)` (name or addresses changed), `up`, `down`, `message(obj)`, `media(buf)`, `seen-as(addr)`

Packets by first byte: 1 hello, 2 join, 3 sealed data, 4 media. A link is up only after the friend proves it heard this run's random id. It is down after 6 seconds of silence or a goodbye, and every new link uses fresh keys.

- [ ] Failing tests: 30% loss, duplicates and reordering still deliver 50 messages once and in order; joining with a code pairs both sides and both go up; a used code cannot pair a second person; an expired code is refused; a stranger's packets do nothing; a recorded hello replayed later does not disturb a live link; both restart and reconnect with no code; one side moves to a new port and they reconnect; `number()` matches on both sides; media passes through; stopping one side takes the other down
- [ ] Implement, tests pass, commit

### Task 3: Getting through the router

**Files:** Create `src/core/addresses.js`, `src/core/router.js`. Test `test/addresses.test.js`, `test/router.test.js`, `test/nat/run.sh`.

**Interfaces (produces):**
- `localAddrs(port, interfaces?) -> string[]`, `isPublicIPv4(ip) -> boolean`
- `openPort({port, interfaces?}) -> Promise<{status: 'open'|'no-router'|'refused'|'shared-address', externalIp, externalPort}>`, `closePort()`

- [ ] Failing tests: link-local and loopback addresses are skipped; 10/8, 172.16/12, 192.168/16, 100.64/10 are not public; a fake router gives `open`; a router that refuses gives `refused`; a private external address gives `shared-address`; no answer gives `no-router`
- [ ] Implement over SSDP and SOAP, tests pass
- [ ] `test/nat/run.sh`: two network namespaces behind two NAT routers. Only one runs miniupnpd: the pair connects. Neither does but both know their address: the pair connects. Commit

### Task 4: Consent

**Files:** Create `src/core/consent.js`. Test `test/consent.test.js`.

**Interfaces (produces):** `new Session({send, number, askTimeoutMs = 60000})`, an EventEmitter: `request(mode)`, `cancel()`, `allow({screen})`, `confirm()`, `deny()`, `stop(reason)`, `receive(msg)`, `linkDown()`, `.state = {role, active: {id, mode, screen}|null, ask: {id, mode, step, number, upgrade}|null}`, `.mayControl`, `.mayCapture`, `.locked`. Events `change`, `started`, `mode`, `ended({reason})`, `signal(data)`

- [ ] Failing tests: `mayCapture` is false until `confirm()`; `confirm()` before `allow()` does nothing; view never gives `mayControl`; moving from view to control needs both steps again and denying keeps view; the number matches; timeout denies; a second request while busy is refused; `stop()` clears `mayControl` before any event fires; an accept for a cancelled request is answered with an end; a dropped link ends it; `.locked` is true only while this PC is being controlled
- [ ] Implement, tests pass, commit

### Task 5: Input

**Files:** Create `src/core/input.js`, `src/main/windows-input.js`. Test `test/input.test.js`, `test/wine/input.js`.

**Interfaces (produces):**
- `new InputGate({backend, area(): {x, y, width, height}, allowed(): boolean})`: `.handle(event)`, `.releaseAll()`
- Events from the viewer: `{t:'m',x,y,s}`, `{t:'b',b,d,x,y,s}`, `{t:'w',dx,dy,s}`, `{t:'k',c,d}`, `{t:'u'}`, x and y from 0 to 1, `s` a rising counter
- Backend: `move(px, py)`, `button(n, down)`, `wheel(dx, dy)`, `key({scan, ext}, down)`, `foreground() -> 'normal'|'admin'|'secure'`

- [ ] Failing tests: nothing reaches the backend unless `allowed()`; bad numbers and unknown keys are dropped; an area at x = -2560 maps correctly; 150% scaled physical areas map correctly; old moves are ignored; `releaseAll` lifts every held key and button even when `allowed()` is false
- [ ] Implement, tests pass
- [ ] Under Wine, `windows-input.js` moves the real cursor to the right pixel and types a key. Commit

### Task 6: The app

**Files:** Create `src/core/relay.js`, `src/main/{main,store,windows,admin}.js`, `src/ui/{preload.js,style.css}`, `src/ui/{home,ask,bar,viewer}.{html,js}`.

- `createRelay({toLink(buf)}) -> {port, fromLink(buf), close()}` on 127.0.0.1
- Home window: name, pairing, friend status, View and Control buttons, connection help, kill key, restart as administrator
- Ask window: the two-step popup, on top, buttons live after 700 ms, no default button
- Bar window: who is connected, Stop, kill key; runs the capture and sends video
- Viewer window: video, toolbar (Ask to control, Start, Switch window, Task Manager, Full screen, Stop), notices for admin windows
- Every IPC call that changes pairing, settings or consent is refused while `session.locked`
- Sharing is refused with a clear message if the kill key cannot be registered
- Pages are sandboxed, context-isolated, have a strict CSP and cannot navigate

- [ ] Implement, app starts, commit

### Task 7: End to end

**Files:** Create `test/e2e/two-apps.test.js`, `test/e2e/nat.sh`.

- [ ] Two real app instances: pair by code, request view, two confirmations, video plays, ask for control, two confirmations, clicks and keys arrive, kill key ends both, held keys are released
- [ ] Deny, cancel, taken kill key, and closing one app
- [ ] The same connection through two simulated home routers. Commit

### Task 8: Windows installer

**Files:** Create `build/installer.nsh`, `scripts/build-win.sh`, `README.md`.

- [ ] Build the per-machine NSIS installer with a firewall rule for the app
- [ ] Start the packaged Windows app under Wine
- [ ] README: installing, pairing, what to do when it stays offline. Commit

### Task 9: Review

- [ ] Security and correctness review of the whole project, fix what it finds, rerun everything, deliver the installer
