'use strict';
const os = require('node:os');
const { app, clipboard, desktopCapturer, ipcMain, Menu, powerMonitor, screen, session: web } = require('electron');
const { Link, cleanName } = require('../core/link');
const { Session } = require('../core/consent');
const { InputGate } = require('../core/input');
const { createRelay } = require('../core/relay');
const { makeCode, readCode, parseAddr, MAX_ADDRS } = require('../core/code');
const { localAddrs, isPublicIPv4 } = require('../core/addresses');
const { openPort } = require('../core/router');
const { Store } = require('./store');
const { openWindow } = require('./windows');
const { KillKey, isGoodKey, niceKey } = require('./killkey');

const onWindows = process.platform === 'win32';
const pc = onWindows ? require('./windows-input') : require('./pretend-input');
const PORT = (!app.isPackaged && Number(process.env.LEND_PORT)) || 47800;

// Lets Chromium's video connection reach our relay on this same PC.
app.commandLine.appendSwitch('allow-loopback-in-peer-connection');
// Chromium likes to fetch things from Google in the background. This app talks
// only to the friend's PC and the home router, so Chromium gets no internet.
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns'); // no shouting on the home network

let store, link, door, relay;
let routerState = { status: 'checking' };
let routerChecked = Promise.resolve();
let notice = null;
let front = 'normal';
let sharedScreen = null; // { id, area }
let frontTimer = null;
let leaving = false;
const wins = {};

const friendName = () => store.friend?.name || 'Your friend';

// ---- consent, input and the kill key

const session = new Session({
  send: (m) => link.send({ to: 'session', m }),
  number: (text) => link.number(text),
});
const killKey = new KillKey(() => session.stop('stopped'));
const gate = new InputGate({
  backend: pc,
  area: () => sharedScreen.area,
  allowed: () => session.mayControl && !!sharedScreen,
});

session.on('change', () => {
  // The key works from the moment someone asks until everything has ended.
  if (session.role) killKey.arm(store.killKey);
  else killKey.disarm();
  watchFront();
  showAsk();
  show();
});

session.on('started', async ({ screen: screenId }) => {
  notice = null;
  const { role } = session;
  if (role === 'host') pickScreen(screenId);
  const mine = await createRelay({ toLink: (buf) => link.sendMedia(buf) });
  if (session.role !== role) return mine.close(); // stopped in the meantime
  relay = mine;
  const win = role === 'host'
    ? openWindow('bar', { title: 'Lend a Hand is sharing this screen', onTop: true, at: shownDisplay() })
    : openWindow('viewer', { title: `${friendName()}'s PC` });
  wins[win.kind] = win;
  win.on('closed', () => {
    if (wins[win.kind] === win) session.stop('stopped');
  });
  win.webContents.on('render-process-gone', () => session.stop('problem'));
  if (role === 'helper') wins.home?.minimize();
});

session.on('ended', ({ role, reason }) => {
  gate.releaseAll();
  gate.reset();
  relay?.close();
  relay = null;
  sharedScreen = null;
  front = 'normal';
  for (const kind of ['bar', 'viewer']) {
    const win = wins[kind];
    delete wins[kind];
    win?.destroy();
  }
  const them = friendName();
  notice = {
    denied: `${them} said no.`,
    timeout: `${them} didn't answer.`,
    busy: `${them} was asking you at the same time, or is busy. Try again.`,
    link: `The connection to ${them} dropped, so sharing stopped.`,
    other: `${them} stopped it.`,
    problem: 'Something went wrong with the picture, so sharing stopped.',
    locked: 'Sharing stopped because this PC was locked.',
    stopped: role === 'helper' ? 'You stopped helping.' : 'You stopped sharing.',
  }[reason] || null;
  if (reason === 'cancelled') notice = null;
  if (!leaving && wins.home?.isMinimized()) wins.home.restore();
});

session.on('refused', ({ reason }) => {
  tell('viewer', { type: 'refused', text: reason === 'timeout' ? `${friendName()} didn't answer.` : `${friendName()} said no to control.` });
});
session.on('signal', (data) => {
  if (data?.front) tell('viewer', { type: 'front', state: String(data.front) });
  else if (typeof data?.sdp === 'string') tell(session.role === 'host' ? 'bar' : 'viewer', { type: 'sdp', sdp: data.sdp });
});

// A window that is still opening cannot hear anything yet, so its messages wait.
function tell(kind, message) {
  const win = wins[kind];
  if (!win || win.isDestroyed()) return;
  if (win.listening) win.webContents.send('tell', message);
  else (win.waiting ||= []).push(message);
}

function startListening(kind) {
  const win = wins[kind];
  if (win.listening) return;
  win.listening = true;
  for (const message of win.waiting?.splice(0) || []) tell(kind, message);
}

// Tells the helper when the window in front is one Windows will not let them touch.
function watchFront() {
  if (session.mayControl === !!frontTimer) return;
  clearInterval(frontTimer);
  frontTimer = session.mayControl ? setInterval(() => {
    const now = pc.foreground();
    if (now === front) return;
    front = now;
    session.signal({ front });
  }, 700) : null;
}

// ---- screens

const displays = () => {
  const main = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays()
    .sort((a, b) => (b.id === main) - (a.id === main))
    .map((d, i) => {
      const { width, height } = pixels(d);
      return { id: String(d.id), name: `${i ? `Screen ${i + 1}` : 'Main screen'} (${width} × ${height})` };
    });
};
const pixels = (d) => {
  if (onWindows) return screen.dipToScreenRect(null, d.bounds);
  const s = d.scaleFactor;
  return { x: d.bounds.x * s, y: d.bounds.y * s, width: d.bounds.width * s, height: d.bounds.height * s };
};
const shownDisplay = () => screen.getAllDisplays().find((d) => String(d.id) === sharedScreen?.id);

function pickScreen(id) {
  const all = screen.getAllDisplays();
  const d = all.find((x) => String(x.id) === String(id)) || screen.getPrimaryDisplay();
  sharedScreen = { id: String(d.id), area: pixels(d) };
}

function screensChanged() {
  if (!sharedScreen) return;
  if (shownDisplay()) pickScreen(sharedScreen.id);
  else session.stop('stopped'); // that screen is gone
}

// Hands out the one screen that was agreed to, and only while sharing.
async function giveScreen(request, callback) {
  const allowed = () => session.mayCapture && wins.bar && request.frame === wins.bar.webContents.mainFrame;
  if (!allowed()) return callback(null);
  try {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
    const at = screen.getAllDisplays().findIndex((d) => String(d.id) === sharedScreen?.id);
    const source = sources.find((s) => s.display_id === sharedScreen?.id) || (sources.length === 1 ? sources[0] : sources[at]);
    callback(allowed() && source ? { video: source } : null);
  } catch {
    callback(null);
  }
}

// ---- the connection

function myAddrs() {
  const outside = [];
  if (door?.status === 'open') outside.push(`${door.externalIp}:${door.externalPort}`);
  if (store.address) outside.push(`${store.address}:${link.port}`);
  if (store.seenAs) outside.push(store.seenAs);
  return [...new Set([...outside, ...localAddrs(link.port)])].slice(0, MAX_ADDRS);
}

async function startLink() {
  link = new Link({ identity: store.identity, name: store.name, port: PORT, getAddrs: myAddrs });
  const keep = () => {
    store.friend = link.friend;
    store.save();
    show();
  };
  link.on('paired', keep);
  link.on('friend', keep);
  link.on('up', () => {
    notice = null;
    keep();
  });
  link.on('down', () => {
    session.linkDown();
    show();
  });
  link.on('message', (m) => {
    if (m?.to === 'session') session.receive(m.m);
  });
  link.on('media', (buf) => relay?.fromLink(buf));
  link.on('seen-as', (addr) => {
    const { ip, family } = parseAddr(addr);
    if (store.seenAs === addr || family !== 4 || !isPublicIPv4(ip)) return;
    store.seenAs = addr;
    store.save();
  });
  await link.start();
  if (store.friend) link.setFriend(store.friend);
}

function checkRouter() {
  routerState = { status: 'checking' };
  show();
  routerChecked = (async () => {
    const old = door;
    door = null;
    await old?.close();
    const found = await openPort({ port: link.port });
    if (leaving) return found.close();
    door = found;
    routerState = { status: found.status };
    show();
  })().catch(() => {
    routerState = { status: 'no-router' };
    show();
  });
  return routerChecked;
}

// ---- what the pages may ask for

// Changing who can reach this PC, or how it is stopped, is for the person
// sitting at it. While someone else has the mouse, all of it is refused.
const locked = (fn) => (...args) => (session.locked ? { error: `Stop sharing first. ${friendName()} is controlling this PC right now.` } : fn(...args));

const actions = {
  home: {
    state: () => homeState(),
    setName: locked((name) => {
      store.name = cleanName(name) || store.name;
      link.name = store.name;
      store.save();
      show();
    }),
    copyCode: locked(async () => {
      await routerChecked;
      const { secret } = link.openInvite();
      clipboard.writeText(makeCode({ pub: store.identity.pub, secret, addrs: myAddrs() }));
      return { ok: true };
    }),
    useCode: locked((text) => {
      const code = readCode(text);
      if (!code) return { error: "That isn't a full Lend a Hand code. Copy the whole message and try again." };
      if (code.pub.equals(store.identity.pub)) return { error: "That's your own code. Send it to your friend, and paste theirs here." };
      const friend = { pub: code.pub, name: '', addrs: code.addrs, joinSecret: code.secret };
      if (link.friend?.pub.equals(code.pub)) link.learn(friend);
      else if (link.friend?.name) return { error: `You're paired with ${link.friend.name}. Unpair first to connect with someone else.` };
      else link.setFriend(friend);
      store.friend = link.friend;
      store.save();
      notice = null;
      show();
      return { ok: true };
    }),
    unpair: locked(() => {
      session.stop('stopped');
      link.setFriend(null);
      store.friend = null;
      store.save();
      notice = null;
      show();
    }),
    ask: (mode) => {
      if (!link.online) return;
      notice = null;
      session.request(mode);
    },
    stop: () => (session.role === 'helper' && session.ask ? session.cancel() : session.stop('stopped')),
    setKillKey: locked((accelerator) => {
      if (!isGoodKey(accelerator)) return { error: 'Use two of Ctrl, Alt and Shift with a letter or number, or an F key.' };
      const free = killKey.arm(accelerator);
      if (free) {
        store.killKey = accelerator;
        store.save();
      }
      if (session.role) killKey.arm(store.killKey);
      else killKey.disarm();
      show();
      return free ? { ok: true } : { error: `Another program already uses ${niceKey(accelerator)}. Try a different one.` };
    }),
    setAddress: locked((text) => {
      const ip = String(text).trim();
      if (ip && !isPublicIPv4(ip)) return { error: 'That should look like 81.2.69.142. Addresses that start with 192.168 or 10 only work inside your home.' };
      store.address = ip;
      store.save();
      show();
      return { ok: true };
    }),
    checkRouter: locked(() => checkRouter().then(() => ({ ok: true }))),
    restartAsAdmin: locked(restartAsAdmin),
  },
  ask: {
    state: () => askState(),
    allow: locked((screenId) => {
      if (killKey.arm(store.killKey)) session.allow({ screen: screenId });
      else showAsk();
    }),
    confirm: locked(() => {
      if (killKey.armed) session.confirm();
    }),
    deny: () => session.deny(),
  },
  bar: {
    state: () => ({ relayPort: relay?.port, friend: friendName(), mode: session.active?.mode, killKey: niceKey(store.killKey) }),
    sdp: (sdp) => session.signal({ sdp: String(sdp) }),
    failed: () => session.stop('problem'),
    stop: () => session.stop('stopped'),
  },
  viewer: {
    state: () => ({
      relayPort: relay?.port, friend: friendName(), mode: session.active?.mode, ask: session.state.ask,
      killKey: killKey.armed ? niceKey(killKey.armed) : null,
    }),
    sdp: (sdp) => session.signal({ sdp: String(sdp) }),
    failed: () => session.stop('problem'),
    askControl: () => session.request('control'),
    stop: () => session.stop('stopped'),
  },
};

function homeState() {
  const { role, active, ask } = session.state;
  const mine = localAddrs(link.port).find((a) => !a.startsWith('['));
  return {
    name: store.name,
    friend: link.friend && { name: link.friend.name },
    online: link.online,
    role, active, ask, notice,
    router: routerState.status,
    address: store.address,
    port: link.port,
    localIp: mine ? parseAddr(mine).ip : null,
    killKey: niceKey(store.killKey),
    canBeAdmin: onWindows && !pc.isAdmin(),
  };
}

function askState() {
  const { ask } = session.state;
  return ask && session.role === 'host' ? {
    ...ask,
    friend: friendName(),
    displays: ask.upgrade ? [] : displays(),
    killKey: niceKey(store.killKey),
    killKeyWorks: killKey.armed === store.killKey,
  } : null;
}

const show = () => {
  if (!link || leaving) return;
  tell('home', { type: 'state', state: homeState() });
  tell('bar', { type: 'mode', mode: session.active?.mode });
  tell('viewer', { type: 'mode', mode: session.active?.mode, ask: session.state.ask });
};

function showAsk() {
  const wanted = session.role === 'host' && !!session.ask;
  if (!wanted) {
    const win = wins.ask;
    delete wins.ask;
    win?.destroy();
  } else if (wins.ask) {
    tell('ask', { type: 'state', state: askState() });
  } else {
    const win = openWindow('ask', { title: `${friendName()} is asking`, onTop: true });
    wins.ask = win;
    win.once('show', () => win.flashFrame(true));
    win.on('closed', () => {
      if (wins.ask === win) session.deny();
    });
  }
}

// Each page may only use its own list above, and only from our own files.
const senderKind = (e) => Object.keys(wins).find((k) => wins[k].webContents === e.sender && e.senderFrame === e.sender.mainFrame);

ipcMain.handle('act', (e, name, ...args) => {
  const kind = senderKind(e), list = actions[kind];
  if (!list || !Object.hasOwn(list, name)) return;
  if (name === 'state') startListening(kind); // every page asks this once it can hear
  return list[name](...args);
});
ipcMain.on('input', (e, event) => {
  if (senderKind(e) === 'bar') gate.handle(event);
});

// ---- starting and leaving

function openHome() {
  wins.home = openWindow('home', { title: 'Lend a Hand' });
  wins.home.on('closed', () => {
    delete wins.home;
    app.quit();
  });
}

async function closeConnection() {
  session.stop('stopped');
  const old = door;
  door = null;
  await Promise.race([
    Promise.all([link?.stop(), old?.close()]),
    new Promise((r) => setTimeout(r, 1500)),
  ]);
}

async function restartAsAdmin() {
  await closeConnection();
  app.releaseSingleInstanceLock();
  if (pc.startAsAdmin(process.execPath, '')) {
    leaving = true;
    return app.exit(0);
  }
  // They said no to Windows' question, so carry on as before.
  app.requestSingleInstanceLock();
  await startLink();
  checkRouter();
  return { error: 'Windows did not start it as administrator.' };
}

app.on('before-quit', (e) => {
  if (leaving) return;
  leaving = true;
  e.preventDefault();
  closeConnection().finally(() => app.exit(0));
});
app.on('window-all-closed', () => app.quit());
app.on('second-instance', () => {
  wins.home?.restore();
  wins.home?.focus();
});

// Whatever goes wrong, never leave someone's keys held down or screen shared.
process.on('uncaughtException', (error) => {
  console.error(error);
  try { gate.releaseAll(); } catch { /* nothing more to try */ }
  app.exit(1);
});

if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    app.setAppUserModelId('app.lend-a-hand');
    store = new Store(app.getPath('userData'));
    await store.load();
    web.defaultSession.setPermissionRequestHandler((wc, permission, done) => {
      done(wc === wins.bar?.webContents && ['media', 'display-capture'].includes(permission) || (wc === wins.viewer?.webContents && permission === 'fullscreen'));
    });
    web.defaultSession.setSpellCheckerEnabled(false);
    web.defaultSession.webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !url.startsWith('file://') }));
    web.defaultSession.setPermissionCheckHandler(() => false);
    web.defaultSession.setDisplayMediaRequestHandler(giveScreen);
    for (const change of ['display-metrics-changed', 'display-added', 'display-removed']) screen.on(change, screensChanged);
    // Nobody is there to watch a locked PC.
    for (const away of ['lock-screen', 'suspend']) powerMonitor.on(away, () => session.role === 'host' && session.stop('locked'));
    await startLink();
    openHome();
    checkRouter();
  });
}
