# Lend a Hand

See or use your friend's Windows PC, with their permission, so you can do the
fiddly bit for them. For two people, on Windows 10 or 11 (64-bit).

It connects your two PCs straight to each other. There is no server, no account
and nothing to pay for.

## Install (both of you)

1. Run `Lend-a-Hand-Setup.exe` (it's in the `installer` folder) and say yes when
   Windows asks for permission.
2. Windows may first show a blue "Windows protected your PC" box, because the
   app isn't signed with a paid certificate. Choose **More info**, then
   **Run anyway**. Only do this with a copy that came from one of you.

The installer also lets this one app receive connections through Windows
Firewall. Uninstalling removes that again. A different antivirus or firewall may
ask you separately.

## Pair (once)

1. Both open the app.
2. One of you presses **Copy my code** and pastes it to the other on Discord.
3. The other pastes it under **Or paste the code they sent you** and presses
   **Connect**.

A code works once and runs out after 10 minutes. It contains that PC's internet
address, so send it privately, not in a server channel.

## Use it

1. Press **View** (see their screen) or **Control** (use their mouse and
   keyboard).
2. Your friend presses **Allow**. Then you both see the same 4-digit number.
   Read yours out. If it matches, they say yes a second time.

Changing from viewing to controlling asks twice again.

**To stop: Ctrl+Alt+Q**, on either PC, at any time. The **Stop** button on the
bar does the same. You can change the keys in Settings. If the connection drops,
sharing ends by itself.

On some keyboards, German for example, Ctrl+Alt+Q is also how you type @. If
that's you, pick a different stop key in Settings.

## Good to know

- **While they have control, your friend can do anything you can do** on that PC.
  Only pair with someone you trust, and watch the screen.
- **Everything on the screen is visible** to your friend while you share,
  including messages and notifications. If you have several screens, you pick the
  one to share when you press Allow.
- **Installers and other administrator programs:** Windows blocks your friend's
  clicks on these. Click them yourself, or use **Settings > Restart as
  administrator** first. The Windows "Do you want to allow this app?" screen
  always has to be answered by the person at that PC.
- **Games:** it is made for menus, launchers and settings. Some games ignore
  this kind of mouse and keyboard input, and anti-cheat software may object to
  it. Don't use Control inside an online game.
- Nobody can connect while the app is closed, and nothing starts by itself.

## If it says offline

Open **Not connecting?** in the app and work down the list:

1. Check that you both have the app open.
2. Swap fresh codes, both ways. Home internet addresses change now and then.
3. Look up "what is my IP", type the answer in the app, and swap codes again.
4. On **one** of your routers, turn on UPnP, or forward UDP port 47800 to that
   PC.

Some internet providers put many homes behind one shared address, and then step 4
does nothing. It only needs to work from one side, so try the other person's
router. If both of your providers do this, a direct connection may not be
possible.

## For developers

```
npm install
npm start            # run it
npm test             # core tests
npm run test:e2e     # two copies of the app together (needs Playwright, xdotool and Xvfb)
npm run build:win    # makes dist/Lend-a-Hand-Setup.exe (on Linux, needs Wine)
```

`test/nat` and `test/e2e/nat.sh` build pretend home routers with Linux network
namespaces, and need root. `test/wine/input.js` checks the mouse and keyboard
code; run it with Node on Windows or Wine. The design is in
`docs/superpowers/specs`.
