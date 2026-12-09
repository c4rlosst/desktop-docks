// SteelSeries Arctis 9 (2.4 GHz dongle) battery reader.
//
// Protocol (as implemented by the open-source HeadsetControl project):
//   - HID interface 0 (vendor usage page 0xFFC0)
//   - write [reportId 0x00, 0x20]  -> request status
//   - response byte 3 = battery, raw range 0x64..0x9A
//   - response byte 4 = 0x01 while charging
//
// We open the device per poll and close it again so we never hold the handle
// against SteelSeries GG.
const HID = require('node-hid');

const VID = 0x1038;
const PIDS = [0x12c2, 0x12c4];
const RAW_MIN = 0x64;
const RAW_MAX = 0x9a;
const SETTLE_MS = 400;   // the dongle answers with a stale 0x55 report if asked too early
const TIMEOUT_MS = 2500;
const REPLY_MARKER = 0xaa; // first byte of a real status reply

function findDevice() {
  return HID.devices().find(
    (d) => d.vendorId === VID && PIDS.includes(d.productId) && d.interface === 0
  );
}

function request(path) {
  return new Promise((resolve, reject) => {
    let dev;
    let done = false;
    const finish = (fn, val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(writeTimer);
      try { dev.close(); } catch { /* already closed */ }
      fn(val);
    };
    const timer = setTimeout(() => finish(reject, new Error('timeout')), TIMEOUT_MS);
    let writeTimer;
    try {
      dev = new HID.HID(path);
      dev.on('data', (buf) => { if (buf[0] === REPLY_MARKER) finish(resolve, buf); });
      dev.on('error', (err) => finish(reject, err));
      writeTimer = setTimeout(() => {
        try { dev.write([0x00, 0x20]); } catch (err) { finish(reject, err); }
      }, SETTLE_MS);
    } catch (err) {
      finish(reject, err);
    }
  });
}

async function poll() {
  const info = findDevice();
  if (!info) return { state: 'missing' };

  let buf;
  try {
    buf = await request(info.path);
  } catch (err) {
    // The dongle only sends a real status reply while the headset is linked.
    if (err.message === 'timeout') return { state: 'offline' };
    return { state: 'error', detail: err.message };
  }

  if (process.env.DEBUG_HID) {
    console.log('[arctis9]', Buffer.from(buf.slice(0, 12)).toString('hex'));
  }

  const raw = buf[3];
  // Headset powered off / asleep: the dongle still answers, but the battery
  // byte is outside the valid range.
  if (raw < RAW_MIN) return { state: 'offline' };

  const percent = Math.max(
    0,
    Math.min(100, Math.round(((raw - RAW_MIN) / (RAW_MAX - RAW_MIN)) * 100))
  );
  return { state: 'ok', percent, charging: buf[4] === 0x01 };
}

module.exports = { poll };
