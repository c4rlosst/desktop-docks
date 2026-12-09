// Behaviour shared by every dock window:
//  - click-through everywhere except over a .card
//  - long-press (hold ~0.45 s, then drag) moves the dock
//  - the window is resized to fit its content
//  - the theme (light/dark, accent colour, tint) is applied, and follows changes live
(() => {
  function applyTheme(t) {
    const root = document.documentElement;
    root.dataset.mode = t.mode === 'light' ? 'light' : 'dark';
    if (t.accent) {
      root.dataset.accent = '1';
      root.style.setProperty('--accent', t.accent);
      if (t.tint) root.dataset.tint = '1'; else delete root.dataset.tint;
    } else {
      delete root.dataset.accent;
      delete root.dataset.tint;
      root.style.removeProperty('--accent');
    }
    // Ring / bar colors. One color for everything, or per-level overrides; an unset one falls back
    // to the stylesheet (the default colors, or the accent). Inline values beat the stylesheet.
    for (const k of ['ok', 'mid', 'low', 'chg']) {
      const v = t.bars || (t.status && t.status[k]);
      if (v) root.style.setProperty('--' + k, v); else root.style.removeProperty('--' + k);
    }
  }
  // The main process passes the current theme in the URL, so the first paint is already right.
  try {
    const first = new URLSearchParams(location.search).get('theme');
    if (first) applyTheme(JSON.parse(first));
  } catch { /* fall back to the stylesheet defaults */ }
  window.bridge.onTheme((p) => applyTheme(p.resolved));

  const HOLD_MS = 450;
  const SLOP = 6; // px of movement that cancels a press-and-hold
  const dock = document.getElementById('dock');

  let interactive = false;
  let dragging = false;
  const setInteractive = (on) => {
    if (on === interactive) return;
    interactive = on;
    window.bridge.setInteractive(on);
  };
  document.addEventListener('mousemove', (e) => {
    if (!dragging) setInteractive(!!e.target.closest('.card'));
  });

  let hold = null;
  let swallowClick = false;

  function begin() {
    if (!hold) return;
    dragging = true;
    setInteractive(true);
    try { dock.setPointerCapture(hold.id); } catch { /* pointer already gone: still drag */ }
    document.body.classList.add('dragging');
    window.bridge.dragStart(hold.x, hold.y);
  }

  function finish() {
    if (hold) clearTimeout(hold.timer);
    hold = null;
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove('dragging');
    window.bridge.dragEnd();
    // The button under the pointer must not "click" just because the drag ended on it.
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 120);
  }

  dock.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !e.target.closest('.card')) return;
    hold = { x: e.screenX, y: e.screenY, id: e.pointerId, timer: setTimeout(begin, HOLD_MS) };
  });
  dock.addEventListener('pointermove', (e) => {
    if (dragging) window.bridge.dragMove(e.screenX, e.screenY);
    else if (hold && Math.hypot(e.screenX - hold.x, e.screenY - hold.y) > SLOP) {
      clearTimeout(hold.timer);
      hold = null;
    }
  });
  dock.addEventListener('pointerup', finish);
  dock.addEventListener('pointercancel', finish);
  dock.addEventListener('lostpointercapture', finish);
  dock.addEventListener('click', (e) => {
    if (swallowClick) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  new ResizeObserver(() => {
    window.bridge.resize(Math.ceil(dock.getBoundingClientRect().height));
  }).observe(dock);
})();
