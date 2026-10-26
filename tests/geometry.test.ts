import { describe, expect, it } from "vitest";
import { St, jelly, shape, targetSize, transitionPreset } from "../src/geometry";
import { PRESET } from "../src/spring";

describe("geometri", () => {
  it("durum boyutlari Nusa tablosuyla ayni", () => {
    expect(targetSize(St.Idle)).toEqual({ w: 150, h: 30 });
    expect(targetSize(St.Line)).toEqual({ w: 44, h: 4 });
    expect(targetSize(St.Panel)).toEqual({ w: 420, h: 140 });
    expect(targetSize(St.Panel, true)).toEqual({ w: 520, h: 140 });
    expect(targetSize(St.Hud)).toEqual({ w: 320, h: 36 });
  });

  it("gecis on ayarlari", () => {
    expect(transitionPreset(St.Line, St.Bubble)).toBe(PRESET.soft);
    expect(transitionPreset(St.Bubble, St.Idle)).toBe(PRESET.soft);
    expect(transitionPreset(St.Idle, St.Line)).toBe(PRESET.stiff);
    expect(transitionPreset(St.Line, St.Idle)).toBe(PRESET.stiff);
    expect(transitionPreset(St.Peek, St.Panel)).toBe(PRESET.size);
    expect(transitionPreset(St.Ticker, St.Hud)).toBe(PRESET.size);
  });

  it("kose yaricapi ve kulak acilmayla 14->32 ve 10->22 buyur", () => {
    const idle = shape(150, 30, 640, 220);
    expect(idle.r).toBeCloseTo(14);
    expect(idle.e).toBeCloseTo(10);
    const panel = shape(420, 140, 640, 220);
    expect(panel.r).toBeCloseTo(32);
    expect(panel.e).toBeCloseTo(22);
  });

  it("ince cizgide kulak yukseklikle sinirli", () => {
    const line = shape(44, 4, 640, 220);
    expect(line.r).toBeCloseTo(2);
    expect(line.e).toBeCloseTo(2);
    expect(line.left).toBeCloseTo(298);
  });

  it("jole genisletir ve basar", () => {
    const j = jelly(100, 100, 1);
    expect(j.w).toBeCloseTo(103.5);
    expect(j.h).toBeCloseTo(94);
  });
});
