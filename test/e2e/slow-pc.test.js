'use strict';
const { test, after } = require('node:test');
const { start, stopAll, pair, until } = require('./apps');

after(stopAll);

// Holds a window back, as a busy or slow PC would.
const slowDown = (who, page, ms) => who.app.evaluate(({ app }, [name, delay]) => {
  app.on('browser-window-created', (_e, win) => {
    const load = win.loadFile.bind(win);
    win.loadFile = (file) => (file.endsWith(name) ? setTimeout(() => load(file), delay) : load(file));
  });
}, [`${page}.html`, ms]);

for (const [who, page, n] of [['helper', 'viewer', 0], ['person being helped', 'bar', 1]]) {
  test(`the picture still comes if the ${who}'s window opens slowly`, async () => {
    const at = 83 + n * 2, port = 47803 + n * 2;
    const [ann, bo] = await Promise.all([start('Ann', { display: at, port }), start('Bo', { display: at + 1, port: port + 1 })]);
    await pair(ann, bo);
    await slowDown(n ? bo : ann, page, 2500);
    await (await ann.page('home')).locator('#view').click();
    const ask = await bo.page('ask');
    for (const title of [/wants to view/, /Are you sure/]) {
      await until('the question', async () => title.test(await ask.locator('#title').textContent()) && ask.locator('#yes').isEnabled());
      await ask.locator('#yes').click();
    }
    const viewer = await until('viewer', () => ann.has('viewer') && ann.page('viewer'));
    await until('the picture', () => viewer.evaluate(() => document.getElementById('video').getVideoPlaybackQuality().totalVideoFrames > 2), 9000);
  });
}
