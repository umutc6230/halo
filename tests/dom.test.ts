import { describe, expect, it } from "vitest";
import { arc } from "../src/views/dom";

describe("arc", () => {
  it("tam daire iki yarim yay olarak cizilir (SVG ayni nokta sorununu onler)", () => {
    const d = arc(9, 9, 7.6, 0, 360);
    expect(d.match(/A/g)?.length).toBe(2);
    expect(d.startsWith("M9,1.4")).toBe(true);
  });

  it("yarim yay buyuk-yay bayragi 0, uc ceyrek 1", () => {
    expect(arc(10, 10, 5, 0, 90)).toContain(" 0 0 1 ");
    expect(arc(10, 10, 5, 0, 270)).toContain(" 0 1 1 ");
  });
});
