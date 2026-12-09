// Theme settings: light or dark (or follow Windows), plus an optional accent colour that
// recolours the docks and can tint the cards with it.
//
//   { mode: 'dark' | 'light' | 'system', accent: '#rrggbb' | null, tint: boolean }
//
// accent null means "the default colours" (teal, amber, rose and sky, as the docks always had).
const MODES = [
  { id: 'dark', name: 'Dark' },
  { id: 'light', name: 'Light' },
  { id: 'system', name: 'Match Windows' },
];

// Ready-made accents. Picking one also tints the cards; "Default" turns both off.
const COLORS = [
  { id: 'default', name: 'Default', accent: null },
  { id: 'ocean', name: 'Ocean', accent: '#38bdf8' },
  { id: 'violet', name: 'Violet', accent: '#a78bfa' },
  { id: 'rose', name: 'Rose', accent: '#fb7185' },
  { id: 'sunset', name: 'Sunset', accent: '#fb923c' },
  { id: 'gold', name: 'Gold', accent: '#facc15' },
  { id: 'forest', name: 'Forest', accent: '#4ade80' },
  { id: 'mono', name: 'Mono', accent: '#cbd5e1' },
];

// The colors the rings, bars and sparklines use. By default they follow the level they show
// (good / fair / low) and the charging color; each can be overridden, or `bars` can force one
// color for all of them.
const STATUS = [
  { id: 'ok', name: 'Good', fallback: '#5eead4' },
  { id: 'mid', name: 'Fair', fallback: '#fbbf24' },
  { id: 'low', name: 'Low', fallback: '#fb7185' },
  { id: 'chg', name: 'Charging', fallback: '#7dd3fc' },
];

const DEFAULT_THEME = { mode: 'dark', accent: null, tint: false, bars: null, status: { ok: null, mid: null, low: null, chg: null } };
const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : null);

// Accepts anything (settings file, IPC, env var) and returns a valid theme. `input` may be a
// partial change: anything it leaves out keeps its value from `base`.
function sanitize(input, base = DEFAULT_THEME) {
  const i = input && typeof input === 'object' ? input : {};
  const t = { ...base, ...i };
  const status = { ...(base.status || {}), ...(i.status && typeof i.status === 'object' ? i.status : {}) };
  return {
    mode: MODES.some((m) => m.id === t.mode) ? t.mode : DEFAULT_THEME.mode,
    accent: hex(t.accent),
    tint: !!t.tint,
    bars: hex(t.bars),
    status: Object.fromEntries(STATUS.map((s) => [s.id, hex(status[s.id])])),
  };
}

module.exports = { MODES, COLORS, STATUS, DEFAULT_THEME, sanitize };
