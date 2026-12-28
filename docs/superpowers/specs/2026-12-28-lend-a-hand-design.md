# Lend a Hand: design

Status: approved in conversation on 2026-12-28 ("Build this design").

## Why

Two friends play online together. One finds fiddly PC work easy and the other
does not. Instead of talking them through menus, the first should be able to
see or take over the other's PC for a few minutes. It is used rarely, by two
people who are usually on a Discord call.

## What they decided

- Windows 10 and 11.
- Both people run the same app, and either can ask for the other's screen.
- Two kinds of request: **View** and **Control**.
- Two confirmations, every time, both by the person whose PC it is.
- A quick termination key.
- Secure and smooth.
- Aimed at Windows work: settings, installs, launchers, Discord, mods.

## How it behaves (as approved)

- **Pairing.** One person sends a one-time code over Discord. After that each
  sees the other as online whenever both apps are open. No accounts, and
  nothing to host or pay for.
- **Requesting.** Click View or Control. The other person gets a popup naming
  who is asking and what they will be able to do: Deny / Allow, then
  "Are you sure? Check that Sam sees: 4827" with Cancel / Start sharing.
- Going from View to Control asks again, with both steps.
- **Ending.** Ctrl+Alt+Q ends it at once from either PC and can be changed. A
  bar with a Stop button stays on screen on the shared PC. A dropped
  connection also ends the session.
- **Security.** Screen and input are encrypted and go directly between the PCs.
  Only a paired friend can send a request. No unattended access.
- **Limits.** The friend clicks Windows admin prompts. Some home networks block
  direct connections, and the app says so when that happens.

## Not in version one

Control inside games, file transfer, sound, chat, unattended access, relaying
video through a server, macOS or Linux releases.

## What would make it a failure

- Anything is captured or controlled before the second confirmation.
- The kill key does not work and nobody was told.
- Keys or mouse buttons stay held down on the friend's PC after it ends.
- The person helping can use their control to approve things for themselves.

## Approaches considered

1. **Electron with Chromium's built-in WebRTC (chosen).** Brings screen
   capture, hardware video encoding, bitrate control, encryption and
   connecting through home routers, all well tested. Costs a download of about
   100 MB. The whole flow can be run on Linux during development.
2. **Native Rust app.** Much smaller download, but capture, encoding, jitter
   handling and router traversal would be hand-assembled, and none of it could
   be run in the Linux build machine.
3. **Wrap an existing tool such as RustDesk.** Quickest, but the two-step
   consent and the pairing rules would be bolted onto someone else's flow.

## Calls made by the builder

- **Finding each other.** Free public MQTT brokers run by three different
  organisations, used together so one outage does not matter. They only see
  random-looking topic names and encrypted messages. They never carry video or
  input.
- **Pairing code.** 120 random bits, works once, expires after 10 minutes. The
  two apps use it to swap long-term public keys. Later traffic is encrypted
  with a key made from those, so an old code is useless.
- **Replay protection** uses per-run random ids, not clocks, so a wrong PC clock
  does not break it.
- **Who enforces consent.** The main process on the shared PC. It alone holds
  the session state and it alone can inject input.
- **While someone controls a PC**, that PC's app refuses pairing, settings and
  consent actions. Only Stop works. So the helper cannot approve things for
  themselves.
- **No kill key, no sharing.** If another program already owns the key, the app
  says so and will not share until a working key is chosen.
- **Several monitors.** The person sharing picks one screen in the popup. The
  main screen is the default.
- **Admin windows.** Windows ignores remote clicks on windows that run as
  administrator, which includes many installers. The app tells the helper when
  that is happening, and offers a "Restart as administrator" button on the
  shared PC for sessions that need it.
- **Special keys.** Windows keeps the Start key and Alt+Tab for itself, so the
  viewer has buttons for Start, task switching and Task Manager.
- **Closing the window quits the app.** Nothing stays running in the background.
