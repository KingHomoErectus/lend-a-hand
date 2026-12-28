'use strict';
const $ = (id) => document.getElementById(id);
let friend = '';
let link = null;

function showMode(mode) {
  document.body.classList.toggle('control', mode === 'control');
  $('text').textContent = mode === 'control' ? `${friend} is controlling your PC` : `${friend} can see this screen`;
}

async function share(relayPort) {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 60, max: 60 }, width: { max: 2560 }, height: { max: 1440 }, cursor: 'always' },
    audio: false,
  });
  const [track] = stream.getVideoTracks();
  track.contentHint = 'detail'; // menus and text should stay sharp
  track.addEventListener('ended', () => lend.act('failed'));

  link = connect(relayPort, { onFail: () => lend.act('failed') });
  const video = link.pc.addTransceiver(track, { direction: 'sendonly', streams: [stream] });
  // H.264 first: graphics cards encode it for free, so games keep their frame rate.
  const { codecs } = RTCRtpSender.getCapabilities('video');
  video.setCodecPreferences([...codecs.filter((c) => /h264/i.test(c.mimeType)), ...codecs.filter((c) => !/h264/i.test(c.mimeType))]);
  // Moves may be dropped, as the next one replaces them. Clicks and keys may not.
  for (const [name, options] of [['keys', {}], ['moves', { ordered: false, maxRetransmits: 0 }]]) {
    link.pc.createDataChannel(name, options).addEventListener('message', (e) => {
      try {
        lend.input(JSON.parse(e.data));
      } catch { /* not one of ours */ }
    });
  }
  await link.sendLocal();
  const settings = video.sender.getParameters();
  settings.encodings[0].maxBitrate = 15_000_000;
  settings.encodings[0].maxFramerate = 60;
  await video.sender.setParameters(settings);
}

$('stop').addEventListener('click', () => lend.act('stop'));
lend.onTell((m) => {
  if (m.type === 'mode') showMode(m.mode);
  else if (m.type === 'sdp') link?.takeRemote('answer', m.sdp).catch(() => lend.act('failed'));
});
lend.act('state').then((s) => {
  friend = s.friend;
  $('key').textContent = `${s.killKey} stops it`;
  showMode(s.mode);
  return share(s.relayPort);
}).catch((e) => {
  console.error(e);
  lend.act('failed');
});
