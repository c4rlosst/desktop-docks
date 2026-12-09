// Devices shown on the dock, in display order.
// Each entry needs a poll() returning one of:
//   { state: 'ok', percent, charging }   battery read successfully
//   { state: 'offline' }                 dongle present, device asleep/off
//   { state: 'missing' }                 dongle not plugged in
//   { state: 'unsupported' }             present, but battery can't be read
//   { state: 'error', detail }           read failed
module.exports = [
  { id: 'headset', name: 'Arctis 9', kind: 'headphones', poll: require('./arctis9').poll },
  { id: 'mouse', name: 'RAKK Magan', kind: 'mouse', poll: require('./rakk').poll },
];
