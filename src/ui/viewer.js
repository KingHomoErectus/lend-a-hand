'use strict';
const $ = (id) => document.getElementById(id);
const stage = $('stage'), video = $('video');
let friend = '', mode = 'view', link = null, count = 0;
const channels = {};

function show(m) {
  if (!m.mode) return;
  mode = m.mode;
  const control = mode === 'control';
  document.body.classList.toggle('control', control);
  $('who').textContent = control ? `Controlling ${friend}'s PC` : `Viewing ${friend}'s PC`;
  $('control').hidden = control;
  $('control').disabled = !!m.ask;
  $('keys').hidden = !control;
  if (m.ask) note(m.ask.number ? `Read ${friend} this number: ${m.ask.number}` : `Asking ${friend}…`);
  else if (!$('note').dataset.keep) note('');
}

function note(text, keep = false) {
  $('note').textContent = text;
  $('note').dataset.keep = keep ? 'yes' : '';
}

// ---- the picture

async function takeOffer(sdp) {
  const { relayPort } = await lend.act('state');
  link = connect(relayPort, { onFail: () => lend.act('failed') });
  link.pc.addEventListener('track', ({ receiver, streams, track }) => {
    receiver.jitterBufferTarget = 0; // show each frame as soon as it is here
    video.srcObject = streams[0] || new MediaStream([track]);
  });
  link.pc.addEventListener('datachannel', ({ channel }) => (channels[channel.label] = channel));
  await link.takeRemote('offer', sdp);
  await link.sendLocal();
}
video.addEventListener('playing', () => ($('wait').hidden = true));

// ---- mouse and keyboard

function send(channel, event) {
  if (mode !== 'control' || channels[channel]?.readyState !== 'open') return;
  channels[channel].send(JSON.stringify(event));
}

// Where on their screen this is, allowing for the bars around the picture.
function place(e) {
  const box = stage.getBoundingClientRect();
  const scale = Math.min(box.width / video.videoWidth, box.height / video.videoHeight);
  const w = video.videoWidth * scale, h = video.videoHeight * scale;
  const part = (v) => Math.min(1, Math.max(0, v));
  return {
    x: part((e.clientX - box.left - (box.width - w) / 2) / w),
    y: part((e.clientY - box.top - (box.height - h) / 2) / h),
    s: ++count,
  };
}

stage.addEventListener('pointermove', (e) => video.videoWidth && send('moves', { t: 'm', ...place(e) }));
for (const [name, down] of [['pointerdown', true], ['pointerup', false]]) {
  stage.addEventListener(name, (e) => {
    e.preventDefault();
    if (down) stage.setPointerCapture(e.pointerId);
    if (video.videoWidth) send('keys', { t: 'b', b: e.button, d: down, ...place(e) });
  });
}
// A second button pressed while one is held arrives as a move, not a press.
stage.addEventListener('pointermove', (e) => {
  if (e.button > 0 || (e.button === 0 && e.pointerType === 'mouse')) {
    const bit = [1, 4, 2, 8, 16][e.button];
    send('keys', { t: 'b', b: e.button, d: (e.buttons & bit) !== 0, ...place(e) });
  }
});
stage.addEventListener('contextmenu', (e) => e.preventDefault());
stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  const unit = [1, 33, 800][e.deltaMode];
  send('keys', { t: 'w', dx: e.deltaX * unit, dy: e.deltaY * unit, s: ++count });
}, { passive: false });
for (const [name, down] of [['keydown', true], ['keyup', false]]) {
  window.addEventListener(name, (e) => {
    if (mode !== 'control') return;
    e.preventDefault();
    send('keys', { t: 'k', c: e.code, d: down });
  });
}
const letGo = () => send('keys', { t: 'u' });
window.addEventListener('blur', letGo);

// ---- buttons

for (const b of document.querySelectorAll('nav button')) b.addEventListener('click', () => b.blur());
for (const b of document.querySelectorAll('[data-keys]')) {
  b.addEventListener('click', () => {
    const keys = b.dataset.keys.split(' ');
    for (const c of keys) send('keys', { t: 'k', c, d: true });
    for (const c of keys.reverse()) send('keys', { t: 'k', c, d: false });
  });
}
$('control').addEventListener('click', () => lend.act('askControl'));
$('stop').addEventListener('click', () => lend.act('stop'));
$('full').addEventListener('click', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()));
document.addEventListener('fullscreenchange', () => ($('full').textContent = document.fullscreenElement ? 'Leave full screen' : 'Full screen'));

lend.onTell((m) => {
  if (m.type === 'mode') show(m);
  else if (m.type === 'sdp') takeOffer(m.sdp).catch(() => lend.act('failed'));
  else if (m.type === 'refused') note(m.text, true);
  else if (m.type === 'front') {
    note({
      admin: `That window runs as administrator, so only ${friend} can click it. They can allow it in Settings, “Help with installers”.`,
      secure: `Windows is asking ${friend} for permission. Only they can answer.`,
    }[m.state] || '', m.state !== 'normal');
  }
});
lend.act('state').then((s) => {
  friend = s.friend;
  show(s);
  if (!s.killKey) note('Your stop key is in use by another program. Use the Stop button.', true);
});
