// Arayuzden bagimsiz hesaplar: su plani, pomodoro, soz satiri.

// ---------- Su ----------
export interface WaterCfg {
  bottle: number; // ml
  goal: number; // ml
  start: number; // gunun dakikasi
  end: number;
  on: boolean;
  every: number; // hatirlatma araligi (dk)
}

export interface WaterDay {
  day: string; // YYYYMMDD
  taken: number;
  hours: number[]; // 24 saatlik ml
  nextAt: number; // gunun dakikasi; -1: bugun yok
}

export const WATER_DEFAULT: WaterCfg = { bottle: 500, goal: 2000, start: 480, end: 1020, on: true, every: 15 };
export const EVERY_CHOICES = [15, 20, 30, 45, 60, 90, 120];

/** Hatirlatma sayisini azalt (dir=-1, aralik uzar) ya da artir (dir=1); uclarda sabit kalir. */
export function stepEvery(every: number, dir: 1 | -1): number {
  const i = Math.max(0, EVERY_CHOICES.indexOf(every));
  return EVERY_CHOICES[Math.min(Math.max(i - dir, 0), EVERY_CHOICES.length - 1)];
}
export const SNOOZE_MIN = 5;

/** Nusa: 08:00-17:00 / 2 L / 500 ml -> 36 hatirlatma, 56 ml, 9/sise, 3 dolum. */
export function waterPlan(c: WaterCfg) {
  const reminders = Math.max(1, Math.floor((c.end - c.start) / c.every));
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
  const n = now + c.every;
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
  while (n <= now) n += c.every;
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

// ---------- Maskot (nusa.exe FUN_1400015ee, FUN_14002c375, FUN_1400394a7) ----------
// m: 0 gizli, 1 etrafa bakiniyor, 2 uyuyor, 3 uyandi (sana bakip el salliyor).
export interface Mascot {
  m: 0 | 1 | 2 | 3;
  T: number; // moddaki sure (sn)
  blinkT: number; // sonraki goz kirpmaya kalan (sn)
  phase: number; // kirpma ilerlemesi 0..1; -1: kirpmiyor
  rng: number;
  lookX: number; // uyaninca imlece bakis hedefi
  lookY: number;
}

export const PET_IDLE_SEC = 15;

export function mascotNew(seed = 12345): Mascot {
  return { m: 0, T: 0, blinkT: 2, phase: -1, rng: seed >>> 0, lookX: 0, lookY: 0 };
}

/** Nusa'nin LCG'si: x = x*0x41c64e6d + 0x3039; ((x>>8)&0xffff)/65535. */
function rnd(s: Mascot): number {
  s.rng = (Math.imul(s.rng, 0x41c64e6d) + 0x3039) >>> 0;
  return ((s.rng >>> 8) & 0xffff) / 65535;
}

/** Imlecin notch merkezine gore konumundan bakis yonu (px birimi). */
export function lookAt(dx: number, dy: number): [number, number] {
  return [Math.min(Math.max(dx / 60, -3.5), 3.5), Math.min(Math.max(dy / 80, -1), 2)];
}

/** Kullanici dokundu: bakinan/uyuyan maskot uyanir. true: goz acilma tekmesi uygulanmali. */
export function mascotWake(s: Mascot, dx: number, dy: number): boolean {
  if (s.m !== 1 && s.m !== 2) return false;
  [s.lookX, s.lookY] = lookAt(dx, dy);
  s.m = 3;
  s.T = 0;
  s.blinkT = 3.6;
  s.phase = -1;
  return true;
}

/** Bir kare ilerletir. can: maskot gosterilebilir mi; idle: son girdiden beri sn. true: yeni belirdi. */
export function mascotStep(s: Mascot, dt: number, can: boolean, idle: number): boolean {
  if (!can) {
    s.m = 0;
    s.T = 0;
    return false;
  }
  s.T += dt;
  let appeared = false;
  if (s.m === 0 && idle >= PET_IDLE_SEC) {
    s.m = 1;
    s.T = 0;
    appeared = true;
  } else if (s.m === 1 && s.T > 5.5) {
    s.m = 2;
    s.T = 0;
  } else if (s.m === 3 && s.T > 5.2) {
    s.m = 0;
    s.T = 0;
  }
  if (s.m === 1 || s.m === 3) {
    const slow = s.m === 1;
    s.blinkT -= dt;
    if (s.blinkT <= 0 || s.phase >= 0) {
      s.phase = Math.max(s.phase, 0) + dt / (slow ? 0.32 : 0.15);
      if (s.phase >= 1) {
        s.phase = -1;
        s.blinkT = slow ? 1.4 + rnd(s) * 1.2 : 1.8 + rnd(s) * 2.5;
      }
    }
  } else s.phase = -1;
  return appeared;
}

export interface MascotTarget {
  vis: number;
  lookX: number;
  lookY: number;
  scale: number; // goz acikligi
  smile: number; // ^ ^ gozler
  wave: number; // el sallama
  alpha: number; // moda gore opaklik carpani
}

export function mascotTarget(s: Mascot): MascotTarget {
  const t = s.T;
  switch (s.m) {
    case 1:
      return { vis: 1, lookX: 3.5 * Math.sin(1.1 * t), lookY: 0.6, scale: 1 + 0.05 * Math.sin(0.8 * t), smile: 0, wave: 0, alpha: 0.75 + 0.12 * Math.sin(1.5 * t) };
    case 2:
      return { vis: 1, lookX: 0, lookY: 1.2, scale: 0.12, smile: 0, wave: 0, alpha: 0.5 };
    case 3:
      return {
        vis: 1, lookX: s.lookX, lookY: s.lookY, scale: 1,
        smile: t > 0.3 && t < 3.2 ? 1 : 0, wave: t > 0.4 && t < 2.9 ? 1 : 0,
        alpha: Math.min(1, 0.85 + 0.15 * Math.sin(4 * t)),
      };
    default:
      return { vis: 0, lookX: 0, lookY: 0, scale: 1.15, smile: 0, wave: 0, alpha: 0.7 };
  }
}

/** Goz kirpma: dikey olcek carpani. */
export function blinkFactor(s: Mascot): number {
  return s.phase >= 0 ? 1 - 0.9 * Math.sin(Math.PI * s.phase) : 1;
}
