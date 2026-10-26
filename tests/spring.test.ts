import { describe, expect, it } from "vitest";
import { PRESET, spring, step } from "../src/spring";

const DPI = 1.25;

function curve(from: number, to: number, [k, c]: readonly [number, number], frames: number, lag = 0) {
  const s = spring(from * DPI, k, c);
  const out: (number | null)[] = Array(lag).fill(null);
  for (let i = out.length; i < frames; i++) {
    step(s, to * DPI, 1 / 60);
    out.push(s.x);
  }
  return out;
}

function rms(obs: number[], model: (number | null)[]) {
  const pairs = obs.map((o, i) => [o, model[i]] as const).filter(([, m]) => m !== null) as [number, number][];
  return Math.sqrt(pairs.reduce((a, [o, m]) => a + (o - m) ** 2, 0) / pairs.length);
}

// Nusa 60 fps kaydindan olculen notch yuksekligi (fiziksel px, DPI 1.25).
const LINE_TO_BUBBLE = [6, 8, 12, 22, 27, 27, 33, 38, 43, 48, 53, 56, 60, 63, 66, 68, 70, 72, 73, 74, 75, 76, 76, 77];
const BUBBLE_TO_PANEL = [42, 51, 63, 78, 96, 111, 127, 140, 150, 163, 169, 181, 183, 183, 185, 185, 184, 184, 183, 182, 181, 180, 178, 177];

describe("yay motoru", () => {
  it("cizgi -> bildirim egrisi Nusa ile 1.5 px icinde (110/15.5)", () => {
    expect(rms(LINE_TO_BUBBLE, curve(4, 60, PRESET.soft, 24))).toBeLessThan(1.5);
  });

  it("bildirim -> panel egrisi Nusa ile 5 px icinde (230/19), tepe asimi ~185", () => {
    // Kayitta notch onceki gecisin ortasindaydi (v != 0); model v=0'dan basladigi icin ilk karelerde sapma daha buyuk.
    const m = curve(33, 140, PRESET.size, 24, 1);
    expect(rms(BUBBLE_TO_PANEL, m)).toBeLessThan(5);
    const peak = Math.max(...(m.filter((x) => x !== null) as number[]));
    expect(peak).toBeGreaterThan(182);
    expect(peak).toBeLessThan(188);
  });

  it("dt 0.05 ile sinirlanir: buyuk kare atlamasi patlamaz", () => {
    const s = spring(0, 230, 19);
    step(s, 100, 2);
    expect(Number.isFinite(s.x)).toBe(true);
    expect(s.x).toBeLessThan(100);
  });

  it("durma esigi genel kanallarda degeri hedefe sabitler", () => {
    const s = spring(0.999, 38, 12.3, 0.01);
    step(s, 1, 1 / 60, true);
    expect(s.x).toBe(1);
    expect(s.v).toBe(0);
  });
});
