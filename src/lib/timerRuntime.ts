// Running timers for the timers written in notes. They keep counting while you move between notes.
export type TimerState = { total: number; endsAt: number | null; left: number; done: boolean };

const timers = new Map<string, TimerState>();
const listeners = new Set<() => void>();
let clock = 0;

const fresh = (total: number): TimerState => ({ total, endsAt: null, left: total, done: false });

export function timerState(key: string, total: number): TimerState {
  let t = timers.get(key);
  if (!t || t.total !== total) { t = fresh(total); timers.set(key, t); }
  return t;
}

export function subscribeTimers(f: () => void): () => void {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

const announce = () => listeners.forEach(f => f());

function chime() {
  try {
    const ctx = new AudioContext();
    [0, 0.28, 0.56].forEach(at => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.22);
      o.start(ctx.currentTime + at); o.stop(ctx.currentTime + at + 0.25);
    });
    window.setTimeout(() => void ctx.close(), 1200);
  } catch { /* no sound available */ }
  try { if ("Notification" in window && Notification.permission === "granted") new Notification("Timer done"); } catch { /* not allowed */ }
}

function step() {
  const now = Date.now();
  let running = false;
  for (const t of timers.values()) {
    if (t.endsAt === null) continue;
    t.left = Math.max(0, Math.ceil((t.endsAt - now) / 1000));
    if (t.left <= 0) { t.endsAt = null; t.done = true; t.left = 0; chime(); } else running = true;
  }
  announce();
  if (!running && clock) { window.clearInterval(clock); clock = 0; }
}

export function toggleTimer(key: string, total: number) {
  const t = timerState(key, total);
  if (t.endsAt !== null) { t.left = Math.max(0, Math.ceil((t.endsAt - Date.now()) / 1000)); t.endsAt = null; }
  else {
    if (t.done || t.left <= 0) { t.done = false; t.left = t.total; }
    t.endsAt = Date.now() + t.left * 1000;
    try { if ("Notification" in window && Notification.permission === "default") void Notification.requestPermission(); } catch { /* not allowed */ }
    if (!clock) clock = window.setInterval(step, 250);
  }
  announce();
}

export function resetTimer(key: string, total: number) {
  const t = timerState(key, total);
  t.endsAt = null; t.left = total; t.done = false;
  announce();
}
