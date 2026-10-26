import { describe, expect, it } from "vitest";
import {
  WATER_DEFAULT,
  drink,
  dueReminder,
  firstReminder,
  freshDay,
  lineAt,
  mmss,
  pomoNew,
  pomoTick,
  pomoToggle,
  stepEvery,
  waterPlan,
} from "../src/logic";

describe("su plani", () => {
  it("Nusa varsayilanlariyla ayni sonuc: 36 hatirlatma, 56 ml, 9/sise, 3 dolum", () => {
    expect(waterPlan(WATER_DEFAULT)).toEqual({ reminders: 36, sip: 56, perBottle: 9, refills: 3 });
    // 30 dk aralik: 18 hatirlatma, yudum iki katina cikar.
    expect(waterPlan({ ...WATER_DEFAULT, every: 30 })).toEqual({ reminders: 18, sip: 111, perBottle: 5, refills: 3 });
    // - daha az hatirlatma (aralik uzar), + daha cok; uclarda sabit.
    expect(stepEvery(15, -1)).toBe(20);
    expect(stepEvery(20, 1)).toBe(15);
    expect(stepEvery(15, 1)).toBe(15);
    expect(stepEvery(120, -1)).toBe(120);
  });

  it("yudum saatlik diziye ve toplama eklenir, sise bitince dolum ister", () => {
    const d = freshDay(new Date(2026, 9, 26, 9, 30), WATER_DEFAULT);
    let refill = false;
    for (let i = 0; i < 9; i++) refill = drink(d, WATER_DEFAULT, new Date(2026, 9, 26, 9, 40)) || refill;
    expect(d.taken).toBe(504);
    expect(d.hours[9]).toBe(504);
    expect(refill).toBe(true);
  });

  it("hatirlatma 15 dakikada bir, saat araliginin disinda yok", () => {
    expect(firstReminder(WATER_DEFAULT, 9 * 60 + 21)).toBe(9 * 60 + 36);
    expect(firstReminder(WATER_DEFAULT, 7 * 60)).toBe(480);
    expect(firstReminder(WATER_DEFAULT, 17 * 60)).toBe(-1);
    const d = freshDay(new Date(2026, 9, 26, 9, 21), WATER_DEFAULT);
    expect(dueReminder(d, WATER_DEFAULT, 9 * 60 + 30)).toBe(false);
    expect(dueReminder(d, WATER_DEFAULT, 9 * 60 + 36)).toBe(true);
    expect(d.nextAt).toBe(9 * 60 + 51);
  });
});

describe("pomodoro", () => {
  it("baslat, sure dolunca kisa molaya gecer ve durur", () => {
    const p = pomoNew();
    pomoToggle(p, 0);
    expect(pomoTick(p, 60_000)).toBeNull();
    expect(Math.round(p.remaining)).toBe(24 * 60);
    expect(pomoTick(p, 25 * 60_000)).toBe("focus");
    expect(p.mode).toBe("short");
    expect(p.running).toBe(false);
  });

  it("dorduncu odaktan sonra uzun mola", () => {
    const p = pomoNew();
    p.focusCount = 3;
    pomoToggle(p, 0);
    pomoTick(p, 25 * 60_000);
    expect(p.mode).toBe("long");
  });

  it("mm:ss bicimi", () => {
    expect(mmss(1500)).toBe("25:00");
    expect(mmss(59.2)).toBe("01:00");
  });
});

describe("soz satiri", () => {
  const lines = [
    { t: 1, text: "a" },
    { t: 5, text: "b" },
    { t: 9, text: "c" },
  ];
  it("ikili arama", () => {
    expect(lineAt(lines, 0)).toBe(-1);
    expect(lineAt(lines, 1)).toBe(0);
    expect(lineAt(lines, 6)).toBe(1);
    expect(lineAt(lines, 99)).toBe(2);
  });
});
