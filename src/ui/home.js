'use strict';
const $ = (id) => document.getElementById(id);
let s = null;

function show(state) {
  s = state;
  const { friend, role, active, ask, online } = s;
  const them = friend?.name || 'your friend';
  if (document.activeElement !== $('name')) $('name').value = s.name;
  if (document.activeElement !== $('address')) $('address').value = s.address;

  say(s.notice);
  $('pair').hidden = !!friend;
  $('friend').hidden = !friend;
  $('trouble').hidden = online;
  $('unpair-row').hidden = !friend;
  $('admin').hidden = !s.canBeAdmin;
  document.body.classList.toggle('online', online);

  if (friend) {
    $('friend-name').textContent = friend.name || 'Looking for your friend…';
    $('status').textContent = online ? 'Online' : friend.name
      ? `Offline. ${friend.name} needs to have the app open too.`
      : 'This takes a few seconds. If nothing happens within half a minute, send them your code as well.';
    if (!friend.name) $('trouble').open = true;
  }
  $('ask').hidden = !online || !!role;
  $('busy').hidden = !role;
  $('busy-number').hidden = !(role === 'helper' && ask?.number);
  if (role === 'helper' && ask && !active) {
    $('busy-text').textContent = `Asking ${them} to let you ${ask.mode === 'control' ? 'control' : 'view'} their PC…`;
    $('busy-number').textContent = ask.number || '';
    $('busy-hint').textContent = ask.number ? `Read this number to ${them}. They'll check it and say yes a second time.` : 'They have to say yes twice.';
    $('stop').textContent = 'Cancel';
  } else if (role === 'helper') {
    $('busy-text').textContent = active.mode === 'control' ? `You're controlling ${them}'s PC.` : `You're viewing ${them}'s PC.`;
    $('busy-hint').textContent = `${s.killKey} stops it.`;
    $('stop').textContent = 'Stop';
  } else if (role === 'host') {
    $('busy-text').textContent = !active ? `${them} is asking. Answer in the window that just opened.`
      : active.mode === 'control' ? `${them} is controlling this PC.` : `${them} can see this screen.`;
    $('busy-hint').textContent = active ? `${s.killKey} stops it at once.` : '';
    $('stop').textContent = active ? 'Stop' : 'Say no';
  }

  $('router').textContent = {
    checking: 'Checking your router…',
    open: 'Your router is letting the app through, so the connection should work from your side.',
    'no-router': "Your router didn't open up for the app by itself. That only matters if theirs didn't either.",
    refused: "Your router didn't open up for the app by itself. That only matters if theirs didn't either.",
    'shared-address': "Your internet provider shares one address between several homes, so your friend can't reach you directly. It still works if you can reach them.",
  }[s.router] || '';
  $('port').textContent = s.port;
  $('local-ip').textContent = s.localIp || "this PC's address";
  if (!recording) $('kill-key').textContent = s.killKey;
}

function say(text, bad = false) {
  $('notice').textContent = text || '';
  $('notice').hidden = !text;
  $('notice').classList.toggle('bad', bad);
}

async function act(name, ...args) {
  const answer = await lend.act(name, ...args);
  if (answer?.error) say(answer.error, true);
  return answer;
}

async function copy(button) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'One moment…';
  const answer = await act('copyCode');
  button.disabled = false;
  button.textContent = answer?.ok ? 'Copied. Now paste it to them' : label;
  setTimeout(() => (button.textContent = label), 4000);
}

function onPaste(form, box) {
  $(form).addEventListener('submit', async (e) => {
    e.preventDefault();
    const answer = await act('useCode', $(box).value);
    if (answer?.ok) {
      $(box).value = '';
      if (s.online) say('Already connected.');
    }
  });
}

$('copy').addEventListener('click', () => copy($('copy')));
$('copy2').addEventListener('click', () => copy($('copy2')));
onPaste('paste', 'code');
onPaste('paste2', 'code2');
$('name').addEventListener('change', () => act('setName', $('name').value));
$('view').addEventListener('click', () => act('ask', 'view'));
$('control').addEventListener('click', () => act('ask', 'control'));
$('stop').addEventListener('click', () => act('stop'));
$('recheck').addEventListener('click', () => act('checkRouter'));
$('restart').addEventListener('click', () => act('restartAsAdmin'));
$('address-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if ((await act('setAddress', $('address').value))?.ok) say('Saved. Now swap codes again.');
});

// Unpairing takes two clicks, so it cannot happen by accident.
$('unpair').addEventListener('click', () => {
  const b = $('unpair');
  if (b.dataset.sure) act('unpair');
  else setTimeout(() => {
    delete b.dataset.sure;
    b.textContent = 'Unpair';
  }, 4000);
  b.dataset.sure = 'yes';
  b.textContent = 'Click again to unpair';
});

// Choosing a stop key: click, then press the keys.
let recording = false;
function record(on) {
  recording = on;
  $('kill-key').textContent = on ? 'Press the keys…' : s.killKey;
}
$('kill-key').addEventListener('click', () => record(!recording));
$('kill-key').addEventListener('blur', () => recording && record(false));
window.addEventListener('keydown', async (e) => {
  if (!recording) return;
  e.preventDefault();
  if (e.key === 'Escape') return record(false);
  const key = /^Key([A-Z])$|^Digit([0-9])$|^(F\d+|End|Home|Insert|Delete|PageUp|PageDown)$/.exec(e.code);
  if (!key) return;
  const accelerator = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', key[1] || key[2] || key[3]].filter(Boolean).join('+');
  const answer = await act('setKillKey', accelerator);
  record(false);
  if (answer?.ok) say(`Done. ${s.killKey} now stops everything.`);
});

lend.onTell((m) => m.type === 'state' && show(m.state));
lend.act('state').then(show);
