// RAKK MAGAN mouse (Telink 2.4 GHz dongle, VID 0x248A / PID 0x5B4A).
//
// Protocol (read out of the vendor app RAKK-MAGAN.exe): the dongle's vendor HID interface
// (usage page 0xFF01) takes 8-byte feature reports on report ID 7. To ask a question you send
// [07, cmd, 0...], wait ~10 ms, then read feature report 7 back. The reply echoes the command
// in byte 1. Command 0x89 is the status query, read-only:
//
//   reply: 07 89 <battery> <flag> ...
//
// byte 2 is the battery level in percent (0x26 = 38 matched the 38-40% icon in the vendor app).
// byte 3 reads 1 when the mouse is idle on battery; whether it changes while charging has not
// been observed, so charging is not reported (the ring just shows the percentage).
const HID = require('node-hid');

const VID = 0x248a;
const PID = 0x5b4a;
const VENDOR_PAGE = 0xff01;
const REPORT_ID = 7;
const CMD_STATUS = 0x89;
const REPLY_DELAY_MS = 15;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function poll() {
  const infos = HID.devices().filter((d) => d.vendorId === VID && d.productId === PID);
  if (!infos.length) return { state: 'missing' };

  const info = infos.find((d) => d.usagePage === VENDOR_PAGE);
  if (!info) return { state: 'unsupported' };

  let dev;
  try {
    dev = new HID.HID(info.path); // opened per poll so the vendor app can use it too
  } catch (err) {
    return { state: 'error', detail: err.message };
  }
  try {
    dev.sendFeatureReport([REPORT_ID, CMD_STATUS, 0, 0, 0, 0, 0, 0]);
    await sleep(REPLY_DELAY_MS);
    const r = dev.getFeatureReport(REPORT_ID, 8);
    if (process.env.DEBUG_HID) console.log('[rakk]', Buffer.from(r).toString('hex'));
    if (r[0] !== REPORT_ID || r[1] !== CMD_STATUS) return { state: 'offline' };
    const percent = r[2];
    if (percent > 100) return { state: 'offline' }; // not a percentage: don't invent one
    return { state: 'ok', percent, charging: false };
  } catch (err) {
    return { state: 'offline', detail: err.message };
  } finally {
    try { dev.close(); } catch { /* already closed */ }
  }
}

module.exports = { poll };
