'use strict';
// Stands in for windows-input.js when the app is run on Linux during
// development. Writes down what it was told to do, if asked to.
const fs = require('node:fs');

const file = process.env.LEND_INPUT_LOG;
const note = (what) => (...args) => {
  if (file) fs.appendFileSync(file, `${JSON.stringify([what, ...args])}\n`);
};

module.exports = {
  move: note('move'), button: note('button'), wheel: note('wheel'), key: note('key'),
  foreground: () => 'normal', isAdmin: () => false, startAsAdmin: () => false,
};
