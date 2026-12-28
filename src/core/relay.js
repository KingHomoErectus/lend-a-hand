'use strict';
// Chromium's video connection thinks it is talking to a program on this PC.
// That program is this relay, which passes every packet through our own link.
const dgram = require('node:dgram');

const HERE = '127.0.0.1';

function createRelay({ toLink }) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    let browser = null; // the first local port that spoke to us
    socket.once('error', reject);
    socket.on('message', (buf, from) => {
      if (from.address !== HERE) return;
      browser ??= from.port;
      if (from.port === browser) toLink(buf);
    });
    socket.bind(0, HERE, () => {
      socket.removeListener('error', reject);
      socket.on('error', () => {});
      try {
        socket.setRecvBufferSize(1 << 20);
        socket.setSendBufferSize(1 << 20);
      } catch { /* the default size still works */ }
      let open = true;
      resolve({
        port: socket.address().port,
        fromLink: (buf) => {
          if (open && browser) socket.send(buf, browser, HERE, () => {});
        },
        close: () => {
          if (open) socket.close();
          open = false;
        },
      });
    });
  });
}

module.exports = { createRelay };
