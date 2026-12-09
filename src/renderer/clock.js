const el = (id) => document.getElementById(id);

const timeFmt = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });
const dateFmt = new Intl.DateTimeFormat([], { weekday: 'long', day: 'numeric', month: 'long' });
const monthFmt = new Intl.DateTimeFormat([], { month: 'long', year: 'numeric' });
const weekdayFmt = new Intl.DateTimeFormat([], { weekday: 'narrow' });

// 0 = Sunday ... 6 = Saturday. Follows the system locale where Chromium can tell us.
function firstWeekday() {
  try {
    const loc = new Intl.Locale(navigator.language);
    const info = loc.getWeekInfo ? loc.getWeekInfo() : loc.weekInfo;
    if (info) return info.firstDay % 7; // Intl uses 1 = Monday ... 7 = Sunday
  } catch { /* fall through */ }
  return 0;
}
const FIRST = firstWeekday();

let drawnDay = '';

function drawCalendar(now) {
  el('cal-title').textContent = monthFmt.format(now);
  const grid = el('cal-grid');
  grid.replaceChildren();

  // Header row: narrow weekday names starting from the locale's first day.
  const sunday = new Date(2023, 0, 1); // a known Sunday
  for (let i = 0; i < 7; i++) {
    const d = new Date(sunday);
    d.setDate(1 + ((FIRST + i) % 7));
    const h = document.createElement('div');
    h.className = 'cal-h';
    h.textContent = weekdayFmt.format(d);
    grid.appendChild(h);
  }

  const y = now.getFullYear();
  const m = now.getMonth();
  const lead = (new Date(y, m, 1).getDay() - FIRST + 7) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  const cells = Math.ceil((lead + days) / 7) * 7;
  for (let i = 0; i < cells; i++) {
    const c = document.createElement('div');
    c.className = 'cal-d';
    const n = i - lead + 1;
    if (n < 1 || n > days) {
      c.classList.add('other');
    } else {
      c.textContent = n;
      if (n === now.getDate()) c.classList.add('today');
    }
    grid.appendChild(c);
  }
}

function tick() {
  const now = new Date();
  const parts = timeFmt.formatToParts(now);
  el('time').textContent = parts.filter((p) => p.type === 'hour' || p.type === 'minute' || p.type === 'literal')
    .map((p) => p.value).join('').trim();
  el('ampm').textContent = (parts.find((p) => p.type === 'dayPeriod') || {}).value || '';
  el('date').textContent = dateFmt.format(now);

  const day = now.toDateString();
  if (day !== drawnDay) { // only redraw the calendar when the date changes
    drawnDay = day;
    drawCalendar(now);
  }
  // Wake up again exactly when the minute changes; no per-second timer.
  setTimeout(tick, 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 50);
}

tick();
