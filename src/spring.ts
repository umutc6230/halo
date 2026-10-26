// Nusa'nin yay motorunun birebir karsiligi (nusa.exe FUN_14002c375 / FUN_1400204df).
// Tum animasyonlar bu yarim-ortuk Euler entegratoruyle surulur; CSS gecisi kullanilmaz.

export interface Spring {
  x: number;
  v: number;
  k: number;
  c: number;
}

export const MAX_DT = 0.05;
export const SUBSTEP = 0.004;

export function spring(x: number, k: number, c: number, v = 0): Spring {
  return { x, v, k, c };
}

/** Bir kare boyunca yayi hedefe dogru ilerletir. `snap`: genel kanallardaki durma esigi. */
export function step(s: Spring, target: number, dt: number, snap = false): void {
  const d = Math.min(dt, MAX_DT);
  const n = Math.max(1, Math.ceil(d / SUBSTEP));
  const h = d / n;
  for (let i = 0; i < n; i++) {
    s.v += (-s.k * (s.x - target) - s.c * s.v) * h;
    s.x += s.v * h;
  }
  if (snap && Math.abs(s.v) < 0.05 && Math.abs(s.x - target) < 0.002) {
    s.x = target;
    s.v = 0;
  }
}

/** Nusa kurucusundaki on ayarlar (k, c). */
export const PRESET = {
  size: [230, 19],
  soft: [110, 15.5],
  stiff: [200, 29],
  pop: [230, 9],
  fade: [38, 12.3],
  jelly: [500, 16],
  slide: [420, 41],
  mid: [220, 26],
} as const satisfies Record<string, readonly [number, number]>;
