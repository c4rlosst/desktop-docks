const el = (id) => document.getElementById(id);
const card = el('player');
const art = el('art');

const fmt = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};

// What the helper last told us. The bar is animated locally from this, so the helper only
// has to report every few seconds.
let track = { playing: false, position: 0, duration: 0, at: performance.now() };
let tick = null;

function paintProgress() {
  const elapsed = track.playing ? (performance.now() - track.at) / 1000 : 0;
  let pos = track.position + elapsed;
  if (track.duration > 0) pos = Math.min(pos, track.duration);
  el('t-pos').textContent = fmt(pos);
  el('pfill').style.width = (track.duration > 0 ? (pos / track.duration) * 100 : 0) + '%';
}

function setTicking(on) {
  if (on && !tick) tick = setInterval(paintProgress, 1000);
  if (!on && tick) { clearInterval(tick); tick = null; }
}

function setArt(src) {
  art.querySelector('img')?.remove();
  art.classList.toggle('has-img', !!src);
  if (!src) return;
  const img = document.createElement('img');
  img.alt = '';
  img.src = src;
  art.appendChild(img);
}

function render(m) {
  if (!m.available) {
    card.dataset.state = 'idle';
    el('title').textContent = 'Nothing playing';
    el('artist').textContent = 'Start Spotify to see it here';
    el('t-dur').textContent = '0:00';
    track = { playing: false, position: 0, duration: 0, at: performance.now() };
    setArt('');
    setTicking(false);
    paintProgress();
    return;
  }
  card.dataset.state = m.playing ? 'playing' : 'paused';
  el('title').textContent = m.title || 'Unknown title';
  el('artist').textContent = [m.artist, m.album].filter(Boolean).join(' · ') || ' ';
  el('title').title = m.title || '';
  el('t-dur').textContent = m.duration > 0 ? fmt(m.duration) : '--:--';
  track = { playing: m.playing, position: m.position, duration: m.duration, at: performance.now() };
  if (m.art !== undefined) setArt(m.art); // only sent when the track changes
  setTicking(m.playing);
  paintProgress();
}

el('toggle').addEventListener('click', () => window.bridge.mediaCmd('toggle'));
el('next').addEventListener('click', () => window.bridge.mediaCmd('next'));
el('prev').addEventListener('click', () => window.bridge.mediaCmd('prev'));

window.bridge.onMedia(render);
window.bridge.ready();
