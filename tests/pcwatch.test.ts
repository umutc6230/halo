import { describe, expect, it } from "vitest";
import { briefText, cooldown, lowDisks, type PcStatus } from "../src/pcfmt";

const st = (over: Partial<PcStatus> = {}): PcStatus => ({
  disks: [
    { name: "C:", total_gb: 476, free_gb: 120.4 },
    { name: "D:", total_gb: 100, free_gb: 6.2 },
  ],
  mem_total_gb: 15.3,
  mem_used_pct: 62,
  cpu_pct: 14,
  battery_pct: 80,
  charging: true,
  has_battery: true,
  uptime_h: 5,
  ...over,
});

describe("pcwatch", () => {
  it("dusuk diskleri bulur (10 GB alti ya da %8 alti)", () => {
    expect(lowDisks(st()).map((d) => d.name)).toEqual(["D:"]);
    expect(lowDisks(st({ disks: [{ name: "E:", total_gb: 2000, free_gb: 120 }] }))).toHaveLength(1);
    expect(lowDisks(st({ disks: [{ name: "F:", total_gb: 0, free_gb: 0 }] }))).toHaveLength(0);
  });

  it("ayni uyariyi bekleme suresi dolmadan tekrarlamaz", () => {
    expect(cooldown("t", 1000, 5000)).toBe(true);
    expect(cooldown("t", 1000, 5500)).toBe(false);
    expect(cooldown("t", 1000, 6001)).toBe(true);
  });

  it("sesli raporu dogal bicimde kurar", () => {
    const t = briefText(st());
    expect(t).toContain("C sürücüsünde 120 gigabayt boş.");
    expect(t).toContain("Bellek yüzde 62 dolu, işlemci yüzde 14.");
    expect(t).toContain("Pil yüzde 80, şarjda.");
    expect(briefText(st({ has_battery: false }))).not.toContain("Pil");
  });
});
