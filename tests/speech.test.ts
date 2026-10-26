import { describe, expect, it } from "vitest";
import { speakable, takeSentences } from "../src/speech";

describe("speakable", () => {
  it("markdown, kod, baglanti ve emojiyi ayiklar", () => {
    const md = "## Sonuc\n**Hava** 18°C ☀️, [kaynak](https://x.com/a).\n- `npm` kur\n```js\nx()\n```\nBitti https://a.b/c";
    expect(speakable(md)).toBe("Sonuc\nHava 18°C , kaynak.\nnpm kur\nBitti");
  });
});

describe("takeSentences", () => {
  it("biten cumleleri ayirir, kalan tamponda kalir", () => {
    const [s, rest] = takeSentences("Merhaba Umut, bugün hava güzel. Yarın yağmur var ve", false);
    expect(s).toEqual(["Merhaba Umut, bugün hava güzel."]);
    expect(rest).toBe(" Yarın yağmur var ve");
  });

  it("kisa cumleleri birlestirir, ondaliklari bolmez", () => {
    const [s, rest] = takeSentences("Tamam. Saat 3.5 gibi gelirim, bekle. Son", false);
    expect(s).toEqual(["Tamam. Saat 3.5 gibi gelirim, bekle."]);
    expect(rest).toBe(" Son");
  });

  it("final ise kalani da verir", () => {
    expect(takeSentences("Bitti", true)).toEqual([["Bitti"], ""]);
    expect(takeSentences("Kısa. ", true)).toEqual([["Kısa."], ""]);
  });
});
