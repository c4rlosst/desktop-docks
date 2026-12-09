// RAKK MAGAN mouse (Telink 2.4 GHz dongle, VID 0x248A / PID 0x5B4A).
//
// The battery value lives behind a vendor-specific protocol that is not
// documented. Until it is worked out we only report whether the dongle is
// plugged in, and the UI shows "battery not readable yet" instead of a
// made-up number. Replace the body of poll() once the protocol is known and
// return { state: 'ok', percent, charging } like arctis9.js does.
const HID = require('node-hid');

const VID = 0x248a;
const PID = 0x5b4a;

async function poll() {
  const present = HID.devices().some((d) => d.vendorId === VID && d.productId === PID);
  return present ? { state: 'unsupported' } : { state: 'missing' };
}

module.exports = { poll };
