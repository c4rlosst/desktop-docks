const R = 30;
const CIRC = 2 * Math.PI * R;

const ICONS = {
  headphones:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4.5" height="7" rx="1.8"/><rect x="16.5" y="14" width="4.5" height="7" rx="1.8"/></svg>',
  mouse:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    '<rect x="6" y="2.5" width="12" height="19" rx="6"/><path d="M12 2.5v7M6 9.5h12"/></svg>',
};

const dock = document.getElementById('devices');
const cards = new Map();

function build(d) {
  const el = document.createElement('section');
  el.className = 'card';
  el.innerHTML =
    '<div class="icon"></div>' +
    '<div class="info"><div class="name"></div><div class="status"></div>' +
    '<svg class="spark empty" viewBox="0 0 120 22" preserveAspectRatio="none"><defs>' +
    '<linearGradient id="sg-' + d.id + '" x1="0" y1="0" x2="0" y2="1"><stop class="s0" offset="0"/><stop class="s1" offset="1"/></linearGradient>' +
    '</defs><path class="area"/><path class="line"/></svg></div>' +
    '<div class="gauge"><svg viewBox="0 0 72 72"><circle class="track" cx="36" cy="36" r="' + R + '"/>' +
    '<circle class="fill" cx="36" cy="36" r="' + R + '"/></svg><div class="pct"></div></div>';
  el.querySelector('.icon').innerHTML = ICONS[d.kind] || ICONS.mouse;
  el.querySelector('.name').textContent = d.name;
  el.querySelector('.area').style.fill = 'url(#sg-' + d.id + ')';
  const fill = el.querySelector('.fill');
  fill.style.strokeDasharray = CIRC;
  fill.style.strokeDashoffset = CIRC;
  dock.appendChild(el);
  const refs = {
    el, fill,
    status: el.querySelector('.status'),
    pct: el.querySelector('.pct'),
    spark: el.querySelector('.spark'),
    line: el.querySelector('.spark .line'),
    area: el.querySelector('.spark .area'),
  };
  cards.set(d.id, refs);
  return refs;
}

const levelOf = (p) => (p > 50 ? 'ok' : p > 20 ? 'mid' : 'low');
const word = (p) => (p >= 90 ? 'Full' : p > 50 ? 'Good' : p > 20 ? 'Fair' : 'Low, charge soon');

const IDLE_TEXT = {
  offline: 'Asleep or switched off',
  missing: 'Dongle not plugged in',
  unsupported: 'Connected, no battery data yet',
  error: 'Could not read battery',
};

function sparkPaths(history) {
  if (history.length < 2) return null;
  const t0 = history[0][0];
  const span = Math.max(history[history.length - 1][0] - t0, 1);
  const pts = history.map(([t, p]) => [((t - t0) / span) * 120, 20 - (p / 100) * 18]);
  const line = pts.map(([x, y], i) => (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)).join(' ');
  return { line, area: line + ' L120 22 L0 22 Z' };
}

function render(devices) {
  for (const d of devices) {
    const c = cards.get(d.id) || build(d);
    const ok = d.state === 'ok';
    c.el.dataset.state = ok ? 'ok' : 'idle';
    c.el.dataset.level = ok ? (d.charging ? 'chg' : levelOf(d.percent)) : 'idle';
    c.el.dataset.charging = String(ok && !!d.charging);

    if (ok) {
      c.status.textContent = d.charging ? 'Charging' : word(d.percent);
      c.pct.innerHTML = '<span>' + d.percent + '<small>%</small></span>';
      c.fill.style.strokeDashoffset = CIRC * (1 - d.percent / 100);
    } else {
      c.status.textContent = IDLE_TEXT[d.state] || IDLE_TEXT.error;
      c.pct.textContent = '–';
      c.fill.style.strokeDashoffset = CIRC;
    }

    const paths = ok ? sparkPaths(d.history || []) : null;
    c.spark.classList.toggle('empty', !paths);
    if (paths) {
      c.line.setAttribute('d', paths.line);
      c.area.setAttribute('d', paths.area);
    }
  }
}

// ---- Audio switcher -------------------------------------------------------

const audioEl = document.getElementById('audio');
const AUDIO_ICONS = {
  output:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>',
  input:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>',
};
const FLOW_LABEL = { output: 'Output', input: 'Input' };

// "Headphones (SteelSeries Arctis 9 Game)" -> { main: "Headphones", sub: "Arctis 9 Game" }
function splitName(full) {
  const m = full.match(/^(.*?) \((.*)\)$/);
  if (!m) return { main: full, sub: '' };
  return { main: m[1], sub: m[2].replace(/^SteelSeries /, '') };
}

const audioBody = document.getElementById('audio-body');
const audioToggle = document.getElementById('audio-toggle');
const audioSum = document.getElementById('audio-sum');

function setCollapsed(collapsed, persist) {
  audioEl.classList.toggle('collapsed', collapsed);
  audioToggle.setAttribute('aria-expanded', String(!collapsed));
  if (!persist) return;
  try { localStorage.setItem('audioCollapsed', collapsed ? '1' : '0'); } catch { /* storage unavailable */ }
}
try { setCollapsed(localStorage.getItem('audioCollapsed') === '1', false); } catch { /* default: expanded */ }
audioToggle.addEventListener('click', () => setCollapsed(!audioEl.classList.contains('collapsed'), true));

function renderAudio(list) {
  audioEl.hidden = list.length === 0;
  audioBody.replaceChildren();
  // Collapsed header shows what is active right now: "<output> · <input>".
  audioSum.textContent = ['output', 'input']
    .map((flow) => list.find((d) => d.flow === flow && d.isDefault))
    .filter(Boolean)
    .map((d) => splitName(d.name).main)
    .join(' · ');
  for (const flow of ['output', 'input']) {
    const items = list.filter((d) => d.flow === flow);
    if (!items.length) continue;
    const row = document.createElement('div');
    row.className = 'arow';
    const label = document.createElement('div');
    label.className = 'alabel';
    label.innerHTML = AUDIO_ICONS[flow] + '<span></span>';
    label.querySelector('span').textContent = FLOW_LABEL[flow];
    const grid = document.createElement('div');
    grid.className = 'chips';
    for (const d of items) {
      const { main, sub } = splitName(d.name);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip' + (d.isDefault ? ' active' : '');
      chip.title = d.name;
      chip.setAttribute('aria-pressed', String(d.isDefault));
      const cn = document.createElement('span');
      cn.className = 'cn';
      cn.textContent = main;
      const ca = document.createElement('span');
      ca.className = 'ca';
      ca.textContent = sub;
      chip.append(cn, ca);
      chip.addEventListener('click', () => {
        if (d.isDefault) return;
        for (const c of grid.children) c.classList.remove('active'); // optimistic
        chip.classList.add('active');
        window.bridge.setAudio(d.id); // main pushes the real state back
      });
      grid.appendChild(chip);
    }
    row.append(label, grid);
    audioBody.appendChild(row);
  }
}

// Locked mode is click-through; only the audio card should catch the mouse.
audioEl.addEventListener('mouseenter', () => window.bridge.setInteractive(true));
audioEl.addEventListener('mouseleave', () => window.bridge.setInteractive(false));

// Keep the window exactly as tall as its content.
new ResizeObserver(() => {
  window.bridge.resize(Math.ceil(document.getElementById('dock').getBoundingClientRect().height));
}).observe(document.getElementById('dock'));

window.bridge.onAudio(renderAudio);
window.bridge.onUpdate(render);
window.bridge.onMode((mode) => document.body.classList.toggle('unlocked', mode === 'unlocked'));
window.bridge.ready();
