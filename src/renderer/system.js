const R = 30;
const CIRC = 2 * Math.PI * R;
const STATS = [
  { key: 'cpu', label: 'CPU' },
  { key: 'gpu', label: 'GPU' },
  { key: 'ram', label: 'RAM' },
];

const card = document.getElementById('sys');
const rows = {};

for (const s of STATS) {
  const el = document.createElement('div');
  el.className = 'sstat';
  el.dataset.na = '1';
  el.innerHTML =
    '<div class="gauge"><svg viewBox="0 0 72 72"><circle class="track" cx="36" cy="36" r="' + R + '"/>' +
    '<circle class="fill" cx="36" cy="36" r="' + R + '"/></svg><div class="pct">–</div></div>' +
    '<div class="sl"></div><div class="ss">&nbsp;</div>';
  el.querySelector('.sl').textContent = s.label;
  const fill = el.querySelector('.fill');
  fill.style.strokeDasharray = CIRC;
  fill.style.strokeDashoffset = CIRC;
  card.appendChild(el);
  rows[s.key] = { el, fill, pct: el.querySelector('.pct'), sub: el.querySelector('.ss') };
}

const levelOf = (p) => (p >= 85 ? 'low' : p >= 60 ? 'mid' : 'ok');
const gb = (bytes) => (bytes / 2 ** 30).toFixed(1);

function set(key, percent, sub) {
  const r = rows[key];
  const na = percent == null;
  r.el.dataset.na = na ? '1' : '0';
  r.el.dataset.level = na ? 'idle' : levelOf(percent);
  r.pct.innerHTML = na ? '–' : '<span>' + percent + '<small>%</small></span>';
  r.fill.style.strokeDashoffset = na ? CIRC : CIRC * (1 - percent / 100);
  r.sub.textContent = sub || ' ';
}

function render(s) {
  card.dataset.state = 'ok';
  set('cpu', s.cpu, s.threads + ' threads');
  set('gpu', s.gpu ? s.gpu.util : null, s.gpu ? 'VRAM ' + gb(s.gpu.vram) + ' GB' : 'No GPU data');
  set('ram', Math.round((s.ram.used / s.ram.total) * 100), gb(s.ram.used) + ' / ' + gb(s.ram.total) + ' GB');
}

window.bridge.onSys(render);
window.bridge.ready();
