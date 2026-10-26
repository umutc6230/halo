// Notch durumlari, hedef boyutlar ve sekil (nusa.exe FUN_140025b08, FUN_140026e32, FUN_1400325xx, FUN_14002fb07).
import { PRESET } from "./spring";

export const enum St {
  Ticker = 0, // soz seridi 300x34
  Idle = 1, // saat + sarj 150x30
  Line = 2, // minimal cizgi 44x4
  Peek = 3, // hover yaklasma 160x34
  Bubble = 4, // bildirim 310x60
  Hud = 5, // ses / caps 320x36
  Panel = 6, // panel 420x140 (soz acikken 520x140)
}

const SIZE: Record<number, readonly [number, number]> = {
  0: [300, 34],
  1: [150, 30],
  2: [44, 4],
  3: [160, 34],
  4: [310, 60],
  5: [320, 36],
  6: [420, 140],
};

export function targetSize(state: St, wide = false): { w: number; h: number } {
  if (state === St.Panel && wide) return { w: 520, h: 140 };
  const [w, h] = SIZE[state];
  return { w, h };
}

/** Durum degisiminde boyut yayinin k/c'si. */
export function transitionPreset(from: St, to: St): readonly [number, number] {
  const idleOrLine = (s: St) => s === St.Idle || s === St.Line;
  if ((idleOrLine(from) && to === St.Bubble) || (from === St.Bubble && idleOrLine(to))) return PRESET.soft;
  if ((from === St.Idle && to === St.Line) || (from === St.Line && to === St.Idle)) return PRESET.stiff;
  return PRESET.size;
}

/** Hover hit-test payi: yarim genislige eklenen pay ve kullanilacak genislik/yukseklik. */
export function hitBox(state: St, w: number, h: number): { half: number; h: number } {
  switch (state) {
    case St.Ticker:
      return { half: w / 2 + 6, h: h + 4 };
    case St.Line:
      return { half: 100 / 2 + 6, h: 10 + 4 };
    case St.Idle:
    case St.Peek:
      return { half: w / 2 + 14, h: h + 4 };
    case St.Bubble:
      return { half: w / 2 + 20, h: h + 4 };
    case St.Hud:
      return { half: w / 2 + 34, h: h + 4 };
    default:
      return { half: w / 2 + 20, h: h + 4 };
  }
}

/** Jole: p > 0 iken genislik %3.5 artar, yukseklik %6 basilir. */
export function jelly(w: number, h: number, p: number): { w: number; h: number } {
  return { w: w * (1 + 0.035 * p), h: h * (1 - 0.06 * p) };
}

export interface Shape {
  path: string;
  left: number;
  right: number;
  h: number;
  r: number;
  e: number;
  t: number;
}

/** Notch sekli: ust kosede ters "kulak" yaylari, altta yuvarlak koseler. Pencere koordinatlari. */
export function shape(w: number, hAnim: number, winW: number, winH: number): Shape {
  const h = Math.min(Math.max(hAnim, 2), winH - 2);
  const t = Math.min(Math.max((h - 30) / 110, 0), 1);
  const ww = Math.min(Math.max(w, 2), winW - 2 * 24);
  const r = Math.min(14 + 18 * t, h / 2, ww / 2);
  const e = Math.min(10 + 12 * t, Math.max(h - r, 0));
  const left = (winW - ww) / 2;
  const right = left + ww;
  const f = (n: number) => n.toFixed(2);
  const path =
    `M${f(left - e)},0 A${f(e)},${f(e)} 0 0 1 ${f(left)},${f(e)} ` +
    `L${f(left)},${f(h - r)} A${f(r)},${f(r)} 0 0 0 ${f(left + r)},${f(h)} ` +
    `L${f(right - r)},${f(h)} A${f(r)},${f(r)} 0 0 0 ${f(right)},${f(h - r)} ` +
    `L${f(right)},${f(e)} A${f(e)},${f(e)} 0 0 1 ${f(right + e)},0 Z`;
  return { path, left, right, h, r, e, t };
}
