// The theme window: light/dark, a few ready-made colors, and a color picker. Every change is
// sent to the main process, which restyles the docks immediately.
const $ = (id) => document.getElementById(id);
const HEX = /^#[0-9a-f]{6}$/i;
const FALLBACK_ACCENT = '#38bdf8';

let built = false;
let state = null; // the last payload from the main process
let lastCustom = FALLBACK_ACCENT;
let lastBars = null; // the last single bar color, so switching back to "One color" remembers it

// Colour changes arrive many times a second while dragging in the picker: send at most one
// update every 60 ms, with whatever is newest.
let pending = null;
let timer = null;
function push(patch) {
  // `status` is a nested object: merge it, so two quick edits to different levels both survive.
  const status = patch.status ? { ...(pending && pending.status), ...patch.status } : pending && pending.status;
  pending = { ...pending, ...patch, ...(status ? { status } : {}) };
  if (timer) return;
  timer = setTimeout(async () => {
    const p = pending;
    pending = null;
    timer = null;
    render(await window.bridge.setTheme(p));
  }, 60);
}

function build(p) {
  for (const m of p.modes) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.dataset.id = m.id;
    b.textContent = m.name;
    b.addEventListener('click', () => push({ mode: m.id }));
    $('modes').appendChild(b);
  }
  for (const c of p.colors) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sw' + (c.accent ? '' : ' default');
    b.setAttribute('role', 'radio');
    b.dataset.accent = c.accent || '';
    const dot = document.createElement('span');
    dot.className = 'dot';
    if (c.accent) dot.style.setProperty('--sw', c.accent);
    const name = document.createElement('span');
    name.textContent = c.name;
    b.append(dot, name);
    b.addEventListener('click', () => push({ accent: c.accent, tint: !!c.accent }));
    $('colors').appendChild(b);
  }
  // One row per level the rings and bars can show.
  for (const s of p.statuses) {
    const row = document.createElement('div');
    row.className = 'level';
    row.dataset.id = s.id;
    const pick = document.createElement('label');
    pick.className = 'picker small';
    const input = document.createElement('input');
    input.type = 'color';
    input.setAttribute('aria-label', s.name + ' color');
    input.addEventListener('input', () => push({ status: { [s.id]: input.value } }));
    pick.appendChild(input);
    const name = document.createElement('span');
    name.className = 'ln';
    name.textContent = s.name;
    const tag = document.createElement('span');
    tag.className = 'tag';
    const auto = document.createElement('button');
    auto.type = 'button';
    auto.className = 'link';
    auto.textContent = 'Reset';
    auto.title = 'Back to the default color';
    auto.addEventListener('click', () => push({ status: { [s.id]: null } }));
    row.append(pick, name, tag, auto);
    $('levels').appendChild(row);
  }
  built = true;
}

function render(p) {
  state = p;
  if (!built) build(p);
  const t = p.theme;
  document.documentElement.style.setProperty('--ui', t.accent || '#7dd3fc');

  for (const b of $('modes').children) b.setAttribute('aria-checked', String(b.dataset.id === t.mode));
  for (const b of $('colors').children) b.setAttribute('aria-checked', String((b.dataset.accent || null) === t.accent));

  if (t.accent) lastCustom = t.accent;
  // Leave the controls alone while the user is dragging or typing in them.
  if (document.activeElement !== $('picker')) $('picker').value = t.accent || lastCustom;
  if (document.activeElement !== $('hex')) $('hex').value = t.accent || '';
  $('tint').checked = t.tint && !!t.accent;
  $('tint').disabled = !t.accent;

  // Bars & rings: by level (four colors) or one color for all of them.
  const one = !!t.bars;
  for (const b of $('barmode').children) b.setAttribute('aria-checked', String((b.dataset.bars === 'one') === one));
  $('levels').hidden = one;
  $('onecolor').hidden = !one;
  $('barnote').textContent = one
    ? 'Every ring, progress bar and graph uses this color, whatever the level.'
    : 'Rings and bars change color with the level they show. Set any of them, or leave it on the default.';
  if (one) {
    if (document.activeElement !== $('barpicker')) $('barpicker').value = t.bars;
    if (document.activeElement !== $('barhex')) $('barhex').value = t.bars;
    lastBars = t.bars;
  }
  for (const row of $('levels').children) {
    const id = row.dataset.id;
    const set = t.status[id];
    const fallback = p.statuses.find((s) => s.id === id).fallback;
    const input = row.querySelector('input');
    if (document.activeElement !== input) input.value = set || fallback;
    row.classList.toggle('auto', !set);
    row.querySelector('.tag').textContent = set ? set : 'default';
    row.querySelector('button').hidden = !set;
  }
}

// The native picker fires "input" continuously while you drag.
$('picker').addEventListener('input', (e) => {
  $('hex').value = e.target.value;
  push({ accent: e.target.value, tint: !$('tint').disabled ? $('tint').checked : true });
});
$('hex').addEventListener('input', (e) => {
  let v = e.target.value.trim();
  if (v && v[0] !== '#') v = '#' + v;
  if (HEX.test(v)) {
    $('picker').value = v;
    push({ accent: v, tint: !$('tint').disabled ? $('tint').checked : true });
  }
});
$('hex').addEventListener('blur', () => { if (state) render(state); }); // snap back if left invalid
$('tint').addEventListener('change', (e) => push({ tint: e.target.checked }));

for (const b of $('barmode').children) {
  b.addEventListener('click', () => push({ bars: b.dataset.bars === 'one' ? lastBars || (state && state.theme.accent) || '#7dd3fc' : null }));
}
$('barpicker').addEventListener('input', (e) => { $('barhex').value = e.target.value; push({ bars: e.target.value }); });
$('barhex').addEventListener('input', (e) => {
  let v = e.target.value.trim();
  if (v && v[0] !== '#') v = '#' + v;
  if (HEX.test(v)) { $('barpicker').value = v; push({ bars: v }); }
});
$('barhex').addEventListener('blur', () => { if (state) render(state); });

$('reset').addEventListener('click', () => push({
  mode: 'dark', accent: null, tint: false, bars: null, status: { ok: null, mid: null, low: null, chg: null },
}));

window.bridge.onTheme(render);
window.bridge.getTheme().then(render);
