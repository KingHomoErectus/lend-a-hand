'use strict';
// Starts copies of the real app, each on its own virtual screen, and helps
// tests click through them. Linux only. Needs Xvfb, xdotool and Playwright.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { _electron } = require('playwright');

const ROOT = path.join(__dirname, '..', '..');
const running = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(what, fn, ms = 8000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e.message.split('\n')[0];
    }
    await wait(50);
  }
  throw new Error(`gave up waiting for: ${what} (last: ${last})`);
}

async function start(name, { display, port, size = '1600x900', netns, folder, extra = {} }) {
  const screen = spawn('Xvfb', [`:${display}`, '-screen', '0', `${size}x24`, '-nolisten', 'tcp'], { stdio: 'ignore' });
  await until('screen', () => fs.existsSync(`/tmp/.X11-unix/X${display}`));
  const dir = folder || fs.mkdtempSync(path.join(os.tmpdir(), `lend-${name}-`));
  const inputLog = path.join(dir, 'input.log');
  fs.writeFileSync(inputLog, '');
  const electron = path.join(ROOT, 'node_modules/electron/dist/electron');
  // Inside a pretend home the app has to be started by "ip netns exec".
  const wrapper = path.join(dir, 'run.sh');
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec ${netns ? `ip netns exec ${netns} ` : ''}${electron} "$@"\n`, { mode: 0o755 });
  const app = await _electron.launch({
    executablePath: netns ? wrapper : electron,
    args: [ROOT, '--no-sandbox', `--user-data-dir=${dir}`],
    env: { PATH: process.env.PATH, HOME: dir, LANG: 'C.UTF-8', DISPLAY: `:${display}`, LEND_PORT: String(port), LEND_INPUT_LOG: inputLog, ...extra },
    timeout: 20000,
  });
  const me = {
    name, app, dir, display, problems: [],
    page: (kind) => until(`${name}'s ${kind} window`, () => app.windows().find((w) => w.url().endsWith(`/${kind}.html`))),
    has: (kind) => app.windows().some((w) => !w.isClosed() && w.url().endsWith(`/${kind}.html`)),
    gone: (kind) => until(`${name}'s ${kind} window to close`, () => !me.has(kind)),
    press: (keys) => execFileSync('xdotool', ['key', keys], { env: { ...process.env, DISPLAY: `:${display}` } }),
    x: (...args) => execFileSync('xdotool', args, { env: { ...process.env, DISPLAY: `:${display}` } }).toString(),
    input: () => fs.readFileSync(inputLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    clearInput: () => fs.writeFileSync(inputLog, ''),
    clipboard: () => app.evaluate(({ clipboard }) => clipboard.readText()),
    close: async () => {
      await Promise.race([app.close().catch(() => {}), wait(4000)]);
      screen.kill();
    },
  };
  const watch = (w) => {
    w.on('pageerror', (e) => me.problems.push(String(e)));
    w.on('console', (m) => m.type() === 'error' && me.problems.push(m.text()));
  };
  app.windows().forEach(watch);
  app.on('window', watch);
  running.push(me);
  await (await me.page('home')).locator('#name').fill(name);
  await (await me.page('home')).locator('#name').blur();
  return me;
}

const stopAll = () => Promise.all(running.splice(0).map((a) => a.close()));

async function pair(from, to) {
  const a = await from.page('home'), b = await to.page('home');
  await a.locator('#copy').click();
  const code = await until('the code', async () => {
    const text = await from.clipboard();
    return text.startsWith('LEND') && text;
  });
  await b.locator('#code').fill(`\`${code}\``);
  await b.locator('#paste button').click();
  await online(from);
  await online(to);
  return code;
}

const online = async (who, ms = 15000) => {
  const home = await who.page('home');
  await until(`${who.name} to be online`, async () => (await home.locator('#status').textContent()) === 'Online', ms);
};

module.exports = { start, stopAll, pair, online, until, wait };
