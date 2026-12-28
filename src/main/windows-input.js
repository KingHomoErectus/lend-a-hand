'use strict';
// The only file that talks to Windows directly: moves the mouse, presses keys,
// and notices windows that Windows will not let us touch.
const koffi = require('koffi');

const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');
const advapi32 = koffi.load('advapi32.dll');
const shell32 = koffi.load('shell32.dll');

koffi.pointer('HANDLE', koffi.opaque());
const MOUSEINPUT = koffi.struct('MOUSEINPUT', {
  dx: 'int32_t', dy: 'int32_t', mouseData: 'uint32_t', dwFlags: 'uint32_t', time: 'uint32_t', dwExtraInfo: 'uintptr_t',
});
const KEYBDINPUT = koffi.struct('KEYBDINPUT', {
  wVk: 'uint16_t', wScan: 'uint16_t', dwFlags: 'uint32_t', time: 'uint32_t', dwExtraInfo: 'uintptr_t',
});
const INPUT = koffi.struct('INPUT', { type: 'uint32_t', u: koffi.union({ mi: MOUSEINPUT, ki: KEYBDINPUT }) });
const INPUT_SIZE = koffi.sizeof(INPUT);

const SendInput = user32.func('uint32_t __stdcall SendInput(uint32_t n, INPUT *inputs, int size)');
const GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int index)');
const GetForegroundWindow = user32.func('HANDLE __stdcall GetForegroundWindow()');
const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(HANDLE hwnd, _Out_ uint32_t *pid)');
const OpenInputDesktop = user32.func('HANDLE __stdcall OpenInputDesktop(uint32_t flags, bool inherit, uint32_t access)');
const CloseDesktop = user32.func('bool __stdcall CloseDesktop(HANDLE desktop)');
const OpenProcess = kernel32.func('HANDLE __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)');
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(HANDLE handle)');
const OpenProcessToken = advapi32.func('bool __stdcall OpenProcessToken(HANDLE process, uint32_t access, _Out_ HANDLE *token)');
const GetTokenInformation = advapi32.func('bool __stdcall GetTokenInformation(HANDLE token, int kind, _Out_ uint32_t *info, uint32_t size, _Out_ uint32_t *needed)');
const IsUserAnAdmin = shell32.func('bool __stdcall IsUserAnAdmin()');
const ShellExecuteW = shell32.func('intptr_t __stdcall ShellExecuteW(HANDLE hwnd, str16 verb, str16 file, str16 args, str16 dir, int show)');

const MOVE = 0x0001, ABSOLUTE = 0x8000, WHOLE_DESKTOP = 0x4000, WHEEL = 0x0800, HWHEEL = 0x1000;
const BUTTONS = { // down, up, extra
  0: [0x0002, 0x0004, 0], 1: [0x0020, 0x0040, 0], 2: [0x0008, 0x0010, 0],
  3: [0x0080, 0x0100, 1], 4: [0x0080, 0x0100, 2],
};
const KEY_EXT = 0x0001, KEY_UP = 0x0002, KEY_SCAN = 0x0008;

const mouse = (dwFlags, { dx = 0, dy = 0, mouseData = 0 } = {}) => SendInput(1, [{
  type: 0, u: { mi: { dx, dy, mouseData, dwFlags, time: 0, dwExtraInfo: 0 } },
}], INPUT_SIZE);

function move(px, py) {
  const [x, y, w, h] = [76, 77, 78, 79].map((i) => GetSystemMetrics(i)); // all screens together
  // Windows counts 0 to 65535 across all screens. Aim for the middle of the pixel.
  const at = (p, from, size) => Math.floor(((p - from + 0.5) * 65536) / size);
  mouse(MOVE | ABSOLUTE | WHOLE_DESKTOP, { dx: at(px, x, w), dy: at(py, y, h) });
}

function button(n, down) {
  const [press, lift, mouseData] = BUTTONS[n];
  mouse(down ? press : lift, { mouseData });
}

function wheel(dx, dy) {
  if (dy) mouse(WHEEL, { mouseData: dy >>> 0 });
  if (dx) mouse(HWHEEL, { mouseData: dx >>> 0 });
}

function key({ scan, ext }, down) {
  SendInput(1, [{
    type: 1,
    u: { ki: { wVk: 0, wScan: scan, dwFlags: KEY_SCAN | (ext ? KEY_EXT : 0) | (down ? 0 : KEY_UP), time: 0, dwExtraInfo: 0 } },
  }], INPUT_SIZE);
}

const isAdmin = () => IsUserAnAdmin();

function runsAsAdmin(pid) {
  const proc = OpenProcess(0x1000, false, pid);
  if (!proc) return true; // we may not even look at it
  try {
    const token = [null];
    if (!OpenProcessToken(proc, 0x0008, token)) return true;
    const elevated = [0], needed = [0];
    const ok = GetTokenInformation(token[0], 20, elevated, 4, needed);
    CloseHandle(token[0]);
    return !ok || elevated[0] !== 0;
  } finally {
    CloseHandle(proc);
  }
}

// 'secure': Windows is showing its permission or lock screen.
// 'admin': the window in front runs as administrator and we do not.
function foreground() {
  const desktop = OpenInputDesktop(0, false, 0x0001);
  if (!desktop) return 'secure';
  CloseDesktop(desktop);
  if (isAdmin()) return 'normal';
  const window = GetForegroundWindow();
  if (!window) return 'normal';
  const pid = [0];
  GetWindowThreadProcessId(window, pid);
  return pid[0] && runsAsAdmin(pid[0]) ? 'admin' : 'normal';
}

// Asks Windows to start a program as administrator. False if the person said no.
const startAsAdmin = (file, args) => Number(ShellExecuteW(null, 'runas', file, args, null, 1)) > 32;

module.exports = { move, button, wheel, key, foreground, isAdmin, startAsAdmin };
