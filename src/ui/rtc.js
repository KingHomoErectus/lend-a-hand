'use strict';
// Shared by both ends. The only address either end is ever given is our own
// relay on this PC, so Chromium never looks for a route of its own.
function connect(relayPort, { onFail }) {
  const pc = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' });
  const relay = { candidate: `candidate:1 1 udp 2122260223 127.0.0.1 ${relayPort} typ host`, sdpMid: '0', sdpMLineIndex: 0 };
  pc.addEventListener('connectionstatechange', () => pc.connectionState === 'failed' && onFail());
  return {
    pc,
    async sendLocal() {
      await pc.setLocalDescription();
      await lend.act('sdp', pc.localDescription.sdp.replace(/^a=(candidate|end-of-candidates).*\r\n/gm, ''));
    },
    async takeRemote(type, sdp) {
      await pc.setRemoteDescription({ type, sdp });
      await pc.addIceCandidate(relay);
    },
  };
}
