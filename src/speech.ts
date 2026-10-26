// Sesli yanit icin metin isleme: markdown'u konusulabilir duz metne cevirir, akan cevabi
// cumle cumle seslendirmeye uygun parcalara boler.

/** Markdown/kod/baglantilari ayiklar; TTS'in okuyacagi sade metni dondurur. */
export function speakable(md: string): string {
  return md
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_~|#>]+/g, "")
    .replace(/\p{Extended_Pictographic}️?/gu, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n+\s*/g, "\n")
    .trim();
}

/**
 * Tamponda biten cumleleri ayirir. `final` ise kalan da verilir.
 * Kisa cumleler (< min) sonrakiyle birlestirilir; ilk parca hizli baslasin diye min kucuk tutulabilir.
 */
export function takeSentences(buf: string, final: boolean, min = 24): [string[], string] {
  const out: string[] = [];
  let start = 0;
  let acc = "";
  for (let i = 0; i < buf.length; i++) {
    const c = buf[i];
    const next = buf[i + 1];
    const endMark = (c === "." || c === "!" || c === "?" || c === "…" || c === ":" || c === ";") && (next === undefined ? final : /\s/.test(next));
    if (c === "\n" || endMark) {
      acc += buf.slice(start, i + 1);
      start = i + 1;
      if (acc.trim().length >= min || c === "\n") {
        if (acc.trim()) out.push(acc.trim());
        acc = "";
      }
    }
  }
  let rest = acc + buf.slice(start);
  if (final && rest.trim()) {
    out.push(rest.trim());
    rest = "";
  }
  return [out, rest];
}
