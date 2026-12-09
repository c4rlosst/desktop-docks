// Behaviour shared by every dock window:
//  - click-through everywhere except over a .card
//  - long-press (hold ~0.45 s, then drag) moves the dock
//  - the window is resized to fit its content
(() => {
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
