'use strict';
// One side of the app-to-app test between two pretend homes. Run by nat.sh.
//   node through-routers.js ann|bo <shared folder>
const fs = require('node:fs');
const path = require('node:path');
const { start, stopAll, online, until, wait } = require('./apps');

const [who, dir] = process.argv.slice(2);
const file = (n) => path.join(dir, n);
const put = (n, v) => {
  fs.writeFileSync(file(`${n}.tmp`), JSON.stringify(v));
  fs.renameSync(file(`${n}.tmp`), file(n));
};
const get = (n) => until(n, () => fs.existsSync(file(n)) && [JSON.parse(fs.readFileSync(file(n)))], 25000).then(([v]) => v);
const BITS = 32, CELL = 12;

const sides = {
  async ann() {
    const me = await start('Ann', { display: 91, port: 47800, size: '1920x1080' });
    const home = await me.page('home');
    await home.locator('#copy').click();
    put('code', await until('code', async () => (await me.clipboard()).startsWith('LEND') && me.clipboard()));
    await online(me, 20000);
    console.log('online through the routers');
    await home.locator('#view').click();
    put('number', await until('number', () => home.locator('#busy-number').textContent()));
    const viewer = await me.page('viewer');
    await until('picture', () => viewer.evaluate(() => document.getElementById('video').getVideoPlaybackQuality().totalVideoFrames > 2), 15000);
    console.log('picture is live');
    const where = await get('clock');
    await wait(3000);
    const result = await viewer.evaluate(async ({ x, y, bits, cell }) => {
      const video = document.getElementById('video');
      const canvas = new OffscreenCanvas(bits * cell, 1), ctx = canvas.getContext('2d', { willReadFrequently: true });
      const delays = [], unread = [];
      let frames = 0;
      const began = performance.now();
      await new Promise((done) => {
        const next = () => {
          frames++;
          ctx.drawImage(video, x, y, bits * cell, 1, 0, 0, bits * cell, 1);
          const px = ctx.getImageData(0, 0, bits * cell, 1).data;
          let t = 0;
          for (let i = 0; i < bits; i++) t = t * 2 + (px[(i * cell + cell / 2) * 4] > 128 ? 1 : 0);
          const delay = (Date.now() % 2 ** bits) - t;
          if (delay >= 0 && delay < 60000) delays.push(delay);
          else unread.push(t);
          if (performance.now() - began > 8000) done();
          else video.requestVideoFrameCallback(next);
        };
        video.requestVideoFrameCallback(next);
      });
      const report = { fps: Math.round(frames / 8), size: `${video.videoWidth}x${video.videoHeight}` };
      delays.sort((a, b) => a - b);
      report.delayMs = { typical: delays[delays.length >> 1], worst5pc: delays[Math.floor(delays.length * 0.95)], read: delays.length, unread: unread.length, sample: unread.slice(0, 2).map((t) => (Date.now() % 2 ** bits) - t) };
      const stats = [...(await link.pc.getStats()).values()];
      const inbound = stats.find((s) => s.type === 'inbound-rtp' && s.kind === 'video');
      report.codec = stats.find((s) => s.id === inbound.codecId)?.mimeType;
      report.lost = `${inbound.packetsLost} of ${inbound.packetsReceived}`;
      report.megabits = +(inbound.bytesReceived * 8 / 1e6 / 11).toFixed(1);
      return report;
    }, { ...where, bits: BITS, cell: CELL });
    console.log(JSON.stringify(result));
    if (process.env.SHOTS) await viewer.screenshot({ path: path.join(process.env.SHOTS, 'busy.png') });
    put('result', result);
    await viewer.locator('#stop').click();
    await me.gone('viewer');
    put('done', true);
    if (me.problems.length) throw new Error(me.problems.join('\n'));
  },

  async bo() {
    const me = await start('Bo', { display: 92, port: 47800, size: '1920x1080' });
    const home = await me.page('home');
    await home.locator('#code').fill(await get('code'));
    await home.locator('#paste button').click();
    await online(me, 20000);
    // Paint the time in black and white blocks, sixty times a second.
    await home.evaluate(({ bits, cell, busy }) => {
      const c = document.createElement('canvas');
      Object.assign(c, { width: bits * cell, height: 60 });
      c.style.cssText = 'position:fixed;left:0;top:0;z-index:9';
      document.body.append(c);
      const ctx = c.getContext('2d');
      const draw = () => {
        const t = (Date.now() % 2 ** bits).toString(2).padStart(bits, '0');
        for (let i = 0; i < bits; i++) {
          ctx.fillStyle = t[i] === '1' ? '#fff' : '#000';
          ctx.fillRect(i * cell, 0, cell, 60);
        }
        if (busy) { // a screen that never sits still, the worst case for video
          noise.data.set(crypto.getRandomValues(new Uint8Array(65536)), (Math.random() * (noise.data.length - 65536)) & ~3);
          ctx.putImageData(noise, 0, 60);
        }
        requestAnimationFrame(draw);
      };
      const noise = ctx.createImageData(480, 600);
      if (busy) c.height = 660;
      draw();
    }, { bits: BITS, cell: CELL, busy: !!process.env.BUSY });
    const at = await me.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentBounds());
    const ask = await me.page('ask');
    for (const title of [/wants to view/, /Are you sure/]) {
      await until('the question', async () => title.test(await ask.locator('#title').textContent()) && ask.locator('#yes').isEnabled());
      if (/sure/.test(String(title)) && (await ask.locator('#number').textContent()) !== (await get('number'))) throw new Error('numbers differ');
      await ask.locator('#yes').click();
    }
    put('clock', { x: at.x, y: at.y + 30 });
    await get('done');
    await me.gone('bar');
    if (me.problems.length) throw new Error(me.problems.join('\n'));
  },
};

sides[who]().then(() => 0, (e) => {
  console.log(`${who}: ${e.message}`);
  return 1;
}).then(async (code) => {
  await stopAll();
  process.exit(code);
});
