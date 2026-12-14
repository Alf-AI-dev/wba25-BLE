// Nucleo LED Control: Web Bluetooth app for the 3 LED + 3 button board.
//
// Message format (2 bytes), as the board actually sends it:
//   byte 0 = which LED or button: 0x01, 0x02 or 0x03
//   byte 1 = 0x01 on / pressed, 0x00 off / released
// Examples: app -> board "02 01" = LD2 on.  board -> app "03 00" = B3 released.

// Same UUIDs as firmware/STM32_WPAN/App/p2p_server.c
const SERVICE = '0000fe40-cc7a-482a-984a-7f2ed5b3e58f';
const LED_CHAR = '0000fe41-8e22-4541-9d4c-21edae82ed19';
const BUTTON_CHAR = '0000fe42-8e22-4541-9d4c-21edae82ed19';
const COUNT = 3;

const $ = id => document.getElementById(id);
const leds = [0, 1, 2].map(i => $('led' + i));
const btns = [0, 1, 2].map(i => $('btn' + i));
const switches = leds.map(row => row.querySelector('input'));

let device = null, ledChar = null, buttonChar = null;
let queue = Promise.resolve(); // BLE allows one operation at a time

function setStatus(text, isError = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', isError);
}

const hex = view => Array.from(new Uint8Array(view.buffer, view.byteOffset, view.byteLength),
  b => b.toString(16).padStart(2, '0')).join(' ');

function log(text) {
  const line = new Date().toLocaleTimeString() + '  ' + text + '\n';
  $('log').textContent = (line + $('log').textContent).slice(0, 4000);
}

// Read "number, state" from a 2-byte message. Returns null if it is not valid.
function parse(view) {
  if (view.byteLength < 2) return null;
  const n = view.getUint8(0);
  if (n < 1 || n > COUNT) return null;
  return { index: n - 1, on: view.getUint8(1) !== 0 };
}

function showLed(i, on) {
  leds[i].classList.toggle('on', on);
  switches[i].checked = on;
}

function showButton(i, pressed) { // pressed = null means unknown
  btns[i].classList.toggle('on', pressed === true);
  btns[i].querySelector('.state').textContent = pressed === null ? '–' : pressed ? 'Pressed' : 'Released';
}

function showDisconnected() {
  ledChar = null;
  switches.forEach(s => { s.disabled = true; });
  for (let i = 0; i < COUNT; i++) { showLed(i, false); showButton(i, null); }
  $('connect').textContent = 'Connect';
  $('connect').disabled = false;
}

// The LED characteristic only holds the last message written, so it tells us about one LED at most
async function readLeds() {
  const value = await ledChar.readValue();
  log('LED read   <- ' + hex(value));
  const msg = parse(value);
  if (msg) showLed(msg.index, msg.on);
}

function onButtonValue(e) {
  const value = e.target.value;
  const msg = parse(value);
  log('Button     <- ' + hex(value) + (msg ? '  (B' + (msg.index + 1) + (msg.on ? ' pressed)' : ' released)') : '  (not understood)'));
  if (msg) showButton(msg.index, msg.on);
}

async function connect() {
  $('connect').disabled = true;
  try {
    setStatus('Choose the board named p2pS_…');
    const chosen = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'p2pS' }],
      optionalServices: [SERVICE],
    });
    if (chosen !== device) {
      device = chosen;
      device.addEventListener('gattserverdisconnected', () => {
        log('Disconnected');
        showDisconnected();
        setStatus('Disconnected');
      });
    }
    setStatus('Connecting…');
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(SERVICE);
    ledChar = await service.getCharacteristic(LED_CHAR);
    if (buttonChar) buttonChar.removeEventListener('characteristicvaluechanged', onButtonValue);
    buttonChar = await service.getCharacteristic(BUTTON_CHAR);
    log('Connected to ' + device.name);

    // This first read makes the phone start pairing if it is not paired yet
    const hint = setTimeout(() => setStatus(
      'Pairing: confirm on this device, then press B1 on the board (red LED on).'), 1500);
    try { await readLeds(); } finally { clearTimeout(hint); }

    for (let i = 0; i < COUNT; i++) showButton(i, false); // released until the board says otherwise
    buttonChar.addEventListener('characteristicvaluechanged', onButtonValue);
    await buttonChar.startNotifications();

    switches.forEach(s => { s.disabled = false; });
    $('connect').textContent = 'Disconnect';
    $('connect').disabled = false;
    setStatus('Connected to ' + device.name);
  } catch (err) {
    if (device && device.gatt.connected) device.gatt.disconnect();
    showDisconnected();
    if (err.name === 'NotFoundError') setStatus('No board selected');
    else { setStatus('Could not connect: ' + err.message, true); log('Error: ' + err.message); }
  }
}

// One message per LED: [LED number, 1 = on / 0 = off]
function sendLed(i) {
  const on = switches[i].checked;
  queue = queue.then(async () => {
    if (!ledChar) return;
    const data = new Uint8Array([i + 1, on ? 1 : 0]);
    await ledChar.writeValueWithoutResponse(data);
    log('LED        -> ' + hex(new DataView(data.buffer)) + '  (LD' + (i + 1) + (on ? ' on)' : ' off)'));
    showLed(i, on);
    setStatus('Connected to ' + device.name);
  }).catch(err => {
    setStatus('LED command failed: ' + err.message, true);
    log('Error: ' + err.message);
    showLed(i, !on);
  });
}

switches.forEach((s, i) => s.addEventListener('change', () => sendLed(i)));
$('connect').addEventListener('click', () => {
  if (device && device.gatt.connected) device.gatt.disconnect();
  else connect();
});

if (!navigator.bluetooth) {
  $('connect').disabled = true;
  setStatus(window.isSecureContext
    ? 'This browser has no Web Bluetooth. Use Chrome on Android, or the Bluefy browser on iPhone.'
    : 'Open this page over https:// or localhost. Bluetooth is blocked on plain http.', true);
}
