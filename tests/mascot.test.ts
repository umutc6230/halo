import { describe, expect, it } from "vitest";
import { blinkFactor, lookAt, mascotNew, mascotStep, mascotTarget, mascotWake } from "../src/logic";

const run = (s: ReturnType<typeof mascotNew>, sec: number, can = true, idle = 99) => {
  for (let i = 0; i < sec * 60; i++) mascotStep(s, 1 / 60, can, idle);
};

describe("maskot", () => {
  it("15 sn hareketsizlikten once belirmez, sonra bakinir", () => {
    const s = mascotNew();
    run(s, 1, true, 14);
    expect(s.m).toBe(0);
    expect(mascotStep(s, 1 / 60, true, 15)).toBe(true);
    expect(s.m).toBe(1);
  });

  it("5.5 sn bakinip uyur; uykuda gozler kisilir ve asagi duser", () => {
    const s = mascotNew();
    mascotStep(s, 1 / 60, true, 20);
    run(s, 5.6);
    expect(s.m).toBe(2);
    const t = mascotTarget(s);
    expect(t.scale).toBeCloseTo(0.12);
    expect(t.lookY).toBeCloseTo(1.2);
  });

  it("dokununca uyanir, guler, el sallar, 5.2 sn sonra kaybolur", () => {
    const s = mascotNew();
    mascotStep(s, 1 / 60, true, 20);
    expect(mascotWake(s, 300, 40)).toBe(true);
    expect(s.lookX).toBeCloseTo(3.5);
    expect(s.lookY).toBeCloseTo(0.5);
    // Uyandiran sey dokunus oldugu icin hareketsizlik suresi sifirdan baslar.
    run(s, 1, true, 1);
    expect(mascotTarget(s).smile).toBe(1);
    expect(mascotTarget(s).wave).toBe(1);
    run(s, 4.5, true, 5);
    expect(s.m).toBe(0);
    expect(mascotTarget(s).vis).toBe(0);
  });

  it("gizliyken dokunmak uyandirmaz; kosul bozulunca gizlenir", () => {
    const s = mascotNew();
    expect(mascotWake(s, 0, 0)).toBe(false);
    mascotStep(s, 1 / 60, true, 20);
    run(s, 0.1, false);
    expect(s.m).toBe(0);
  });

  it("goz kirpma uykuluyken 0.32 sn surer ve en kisik halde 0.1'e iner", () => {
    const s = mascotNew();
    mascotStep(s, 1 / 60, true, 20);
    s.blinkT = 0;
    let min = 1, frames = 0;
    for (let i = 0; i < 60; i++) {
      mascotStep(s, 1 / 60, true, 20);
      if (s.phase >= 0) { frames++; min = Math.min(min, blinkFactor(s)); }
    }
    expect(frames).toBeGreaterThanOrEqual(18);
    expect(frames).toBeLessThanOrEqual(20);
    expect(min).toBeLessThan(0.15);
  });

  it("bakis sinirlari", () => {
    expect(lookAt(-1000, -1000)).toEqual([-3.5, -1]);
    expect(lookAt(60, 80)).toEqual([1, 1]);
  });
});
