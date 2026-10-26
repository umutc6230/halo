// Arayuzden bagimsiz hesaplar: su plani, pomodoro, soz satiri.

// ---------- Su ----------
export interface WaterCfg {
  bottle: number; // ml
  goal: number; // ml
  start: number; // gunun dakikasi
  end: number;
  on: boolean;
}

export interface WaterDay {
  day: string; // YYYYMMDD
  taken: number;
  hours: number[]; // 24 saatlik ml
  nextAt: number; // gunun dakikasi; -1: bugun yok
}

export const WATER_DEFAULT: WaterCfg = { bottle: 500, goal: 2000, start: 480, end: 1020, on: true };
export const REMIND_EVERY = 15;
export const SNOOZE_MIN = 5;

/** Nusa: 08:00-17:00 / 2 L / 500 ml -> 36 hatirlatma, 56 ml, 9/sise, 3 dolum. */
export function waterPlan(c: WaterCfg) {
  const reminders = Math.max(1, Math.floor((c.end - c.start) / REMIND_EVERY));
  const sip = Math.round(c.goal / reminders);
  return {
    reminders,
    sip,
    perBottle: Math.max(1, Math.round(c.bottle / sip)),
    refills: Math.max(0, Math.ceil(c.goal / c.bottle) - 1),
  };
}

export function dayKey(d: Date): string {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}

export function minuteOfDay(d: Date): number {
  return d.getHours() * 60 + d.getMinutes();
}

export function freshDay(d: Date, c: WaterCfg): WaterDay {
  return { day: dayKey(d), taken: 0, hours: Array(24).fill(0), nextAt: firstReminder(c, minuteOfDay(d)) };
}

export function firstReminder(c: WaterCfg, now: number): number {
  if (now < c.start) return c.start;
  const n = now + REMIND_EVERY;
  return n < c.end ? n : -1;
}

/** Bir yudum ekler; sise bosaldiysa (dolum gerekiyorsa) true doner. */
export function drink(day: WaterDay, c: WaterCfg, at: Date): boolean {
  const sip = waterPlan(c).sip;
  const before = Math.floor(day.taken / c.bottle);
  day.taken += sip;
  day.hours[at.getHours()] += sip;
  return Math.floor(day.taken / c.bottle) > before;
}

/** Hatirlatma zamani geldiyse true doner ve bir sonrakini kurar. */
export function dueReminder(day: WaterDay, c: WaterCfg, now: number): boolean {
  if (!c.on || day.nextAt < 0 || now < day.nextAt) return false;
  let n = day.nextAt;
  while (n <= now) n += REMIND_EVERY;
  day.nextAt = n < c.end ? n : -1;
  return now < c.end && now >= c.start;
}

// ---------- Pomodoro ----------
export type Mode = "focus" | "short" | "long";
export const POMO_SEC: Record<Mode, number> = { focus: 25 * 60, short: 5 * 60, long: 15 * 60 };

export interface Pomo {
  mode: Mode;
  remaining: number; // sn
  running: boolean;
  endsAt: number; // ms epoch (calisirken)
  focusCount: number;
}

export function pomoNew(): Pomo {
  return { mode: "focus", remaining: POMO_SEC.focus, running: false, endsAt: 0, focusCount: 0 };
}

export function pomoToggle(p: Pomo, nowMs: number): void {
  if (p.running) {
    p.remaining = Math.max(0, (p.endsAt - nowMs) / 1000);
    p.running = false;
  } else {
    p.endsAt = nowMs + p.remaining * 1000;
    p.running = true;
  }
}

export function pomoSet(p: Pomo, mode: Mode): void {
  p.mode = mode;
  p.remaining = POMO_SEC[mode];
  p.running = false;
}

/** Calisan sayaci gunceller; sure dolduysa biten modu doner ve sonraki moda gecer (durmus halde). */
export function pomoTick(p: Pomo, nowMs: number): Mode | null {
  if (!p.running) return null;
  p.remaining = Math.max(0, (p.endsAt - nowMs) / 1000);
  if (p.remaining > 0) return null;
  const done = p.mode;
  if (done === "focus") {
    p.focusCount += 1;
    pomoSet(p, p.focusCount % 4 === 0 ? "long" : "short");
  } else {
    pomoSet(p, "focus");
  }
  return done;
}

export function pomoProgress(p: Pomo): number {
  return 1 - p.remaining / POMO_SEC[p.mode];
}

export function mmss(sec: number): string {
  const s = Math.ceil(sec);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

// ---------- Sozler ----------
export interface LyricLine {
  t: number;
  text: string;
}

/** t anindaki satirin indeksi; ilk satirdan once -1. */
export function lineAt(lines: LyricLine[], t: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}
