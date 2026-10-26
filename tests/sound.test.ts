import { describe, expect, it } from "vitest";
import { RATE, TUNES, synth } from "../src/sound";

describe("bildirim melodisi sentezi", () => {
  it("uzunluk: 0.1 sn on bosluk + son nota bitisi + 0.05 sn", () => {
    const pcm = synth(TUNES.water);
    expect(pcm.length).toBe(Math.floor((0.1 + 0.16 + 0.65 + 0.05) * RATE));
  });

  it("ilk 0.1 sn sessiz, sonra ses var ve kirpilmiyor", () => {
    const pcm = synth(TUNES.task);
    const lead = pcm.subarray(0, Math.floor(0.1 * RATE) - 1);
    expect(Math.max(...lead.map(Math.abs))).toBe(0);
    let peak = 0;
    for (const v of pcm) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeGreaterThan(0.3);
    expect(peak).toBeLessThan(1);
  });

  it("giris rampasi 8 ms: ilk orneklerde genlik kucuk", () => {
    const pcm = synth([[0, 440, 0.5]]);
    const i0 = Math.floor(0.1 * RATE);
    expect(Math.abs(pcm[i0 + 2])).toBeLessThan(0.05);
  });
});
