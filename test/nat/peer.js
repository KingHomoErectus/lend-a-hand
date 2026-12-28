'use strict';
// One PC in the simulated-router test. Prints a line when the link comes up.
//   node peer.js <name> <folder> [--read <other>] [--address <public ip>]
const fs = require('node:fs');
const path = require('node:path');
const { Link } = require('../../src/core/link');
const { createIdentity } = require('../../src/core/crypto');
const { makeCode, readCode } = require('../../src/core/code');
const { localAddrs } = require('../../src/core/addresses');
const { openPort } = require('../../src/core/router');

const [name, dir, ...rest] = process.argv.slice(2);
const opt = (flag) => (rest.includes(flag) ? rest[rest.indexOf(flag) + 1] : null);
const codeFile = (who) => path.join(dir, `${who}.code`);

(async () => {
  const me = createIdentity();
  let outside = [];
  let door, ups = 0;
  setTimeout(async () => {
    console.log(`${name} END ${ups ? 'online' : 'offline'}`);
    await Promise.all([link.stop(), door?.close()]);
    process.exit(0);
  }, 11000);
  const link = new Link({ identity: me, name, getAddrs: () => [...outside, ...localAddrs(link.port)] });
  await link.start();
  door = await openPort({ port: link.port });
  console.log(`${name} router: ${door.status} ${door.externalIp || ''}`);
  if (door.status === 'open') outside.push(`${door.externalIp}:${door.externalPort}`);
  if (opt('--address')) outside.push(`${opt('--address')}:${link.port}`);
  fs.writeFileSync(codeFile(name), makeCode({ pub: me.pub, secret: link.openInvite().secret, addrs: link.getAddrs() }));
  link.on('seen-as', (a) => console.log(`${name} is seen as ${a}`));
  link.on('message', (m) => console.log(`${name} got ${JSON.stringify(m)}`));
  const asked = Date.now();
  link.on('up', () => {
    ups++;
    console.log(`${name} UP after ${Date.now() - asked} ms via ${link.path.addr}`);
    link.send({ from: name });
  });
  const other = opt('--read');
  if (other) {
    while (!fs.existsSync(codeFile(other))) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 50));
    const { pub, secret, addrs } = readCode(fs.readFileSync(codeFile(other), 'utf8'));
    link.setFriend({ pub, name: '', addrs, joinSecret: secret });
  }
})();
