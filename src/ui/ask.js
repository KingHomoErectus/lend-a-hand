'use strict';
const $ = (id) => document.getElementById(id);
let step = 0;

function show(s) {
  if (!s) return;
  const control = s.mode === 'control';
  document.body.classList.toggle('control', control);
  $('title').textContent = step2(s) ? 'Are you sure?' : `${s.friend} wants to ${control ? 'control' : 'view'} your PC`;
  $('what').textContent = step2(s)
    ? `${s.friend} will ${control ? 'see your screen and use your mouse and keyboard' : 'see your screen'} until one of you stops it.`
    : control ? "They'll see your screen and use your mouse and keyboard." : "They'll see your screen. They can't click or type.";
  $('check').hidden = !step2(s);
  $('number').textContent = s.number || '';
  $('screens').hidden = step2(s) || s.displays.length < 2;
  if (!$('screen').options.length) for (const d of s.displays) $('screen').add(new Option(d.name, d.id));
  $('no').textContent = step2(s) ? 'Cancel' : 'Deny';
  $('yes').textContent = step2(s) ? (control ? 'Give control' : 'Start sharing') : 'Allow';
  $('problem').hidden = s.killKeyWorks;
  $('problem').textContent = `You can't share right now, because another program is using your stop key (${s.killKey}). Deny this, then pick a new stop key in Settings.`;
  $('key').textContent = s.killKeyWorks ? `${s.killKey} stops it at any time.` : '';

  if (s.step !== step) {
    // A moment's pause, so a click or key meant for something else cannot say yes.
    step = s.step;
    $('yes').disabled = true;
    setTimeout(() => ($('yes').disabled = !s.killKeyWorks), 700);
  }
}
const step2 = (s) => s.step === 2;

$('no').addEventListener('click', () => lend.act('deny'));
$('yes').addEventListener('click', () => {
  $('yes').disabled = true;
  if (step === 1) lend.act('allow', $('screen').value || null);
  else lend.act('confirm');
});
lend.onTell((m) => m.type === 'state' && show(m.state));
lend.act('state').then(show);
