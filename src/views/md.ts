// Asistan cevaplari icin kucuk, guvenli Markdown gorunumu: yalnizca textContent kullanir (HTML enjekte edilemez).
// Destek: # baslik, - / * / 1. madde, **kalin**, *italik*, `kod`.

function inline(text: string, into: HTMLElement): void {
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) into.append(text.slice(last, m.index));
    const tok = m[0];
    const tag = tok.startsWith("**") ? "b" : tok.startsWith("`") ? "code" : "i";
    const el = document.createElement(tag);
    el.textContent = tag === "b" ? tok.slice(2, -2) : tok.slice(1, -1);
    into.append(el);
    last = m.index! + tok.length;
  }
  if (last < text.length) into.append(text.slice(last));
}

export function renderMd(src: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  for (const raw of src.replace(/\r/g, "").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    const div = document.createElement("div");
    const bullet = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
    const head = line.match(/^#{1,6}\s+(.*)$/);
    if (bullet) {
      div.className = "md-li";
      inline(bullet[1], div);
    } else if (head) {
      div.className = "md-h";
      inline(head[1], div);
    } else inline(line, div);
    frag.append(div);
  }
  return frag;
}
