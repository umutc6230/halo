export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", html = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

/** Mutlak konum (sol-ust, mantiksal px). */
export function pos(e: HTMLElement, x: number, y: number, w?: number, h?: number): HTMLElement {
  e.style.left = `${x}px`;
  e.style.top = `${y}px`;
  if (w !== undefined) e.style.width = `${w}px`;
  if (h !== undefined) e.style.height = `${h}px`;
  return e;
}

/** Merkez noktasina gore konum. */
export function center(e: HTMLElement, cx: number, cy: number, w: number, h: number): HTMLElement {
  return pos(e, cx - w / 2, cy - h / 2, w, h);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clamp01(x: number): number {
  return Math.min(Math.max(x, 0), 1);
}

/** Yuzde halkasi (SVG). start/sweep derece; 0 = saat 12. */
export function arc(cx: number, cy: number, r: number, start: number, sweep: number): string {
  const rad = (d: number) => ((d - 90) * Math.PI) / 180;
  if (sweep >= 359.9) {
    // Baslangic ve bitis ayni noktaya dusunce SVG yayi cizmez; tam daire iki yarim yay olur.
    return `M${cx},${cy - r} A${r},${r} 0 1 1 ${cx},${cy + r} A${r},${r} 0 1 1 ${cx},${cy - r}`;
  }
  const s = Math.max(sweep, 0);
  const x1 = cx + r * Math.cos(rad(start));
  const y1 = cy + r * Math.sin(rad(start));
  const x2 = cx + r * Math.cos(rad(start + s));
  const y2 = cy + r * Math.sin(rad(start + s));
  return `M${x1.toFixed(2)},${y1.toFixed(2)} A${r},${r} 0 ${s > 180 ? 1 : 0} 1 ${x2.toFixed(2)},${y2.toFixed(2)}`;
}

/** Kapak gorselinin baskin rengi (isilti icin). */
export function dominant(src: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = c.height = 16;
      const g = c.getContext("2d");
      if (!g) return resolve("#d8303c");
      g.drawImage(img, 0, 0, 16, 16);
      const d = g.getImageData(0, 0, 16, 16).data;
      let r = 0, gg = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const mx = Math.max(d[i], d[i + 1], d[i + 2]);
        const mn = Math.min(d[i], d[i + 1], d[i + 2]);
        const w = mx - mn > 40 ? 3 : 1; // doygun piksellere agirlik
        r += d[i] * w; gg += d[i + 1] * w; b += d[i + 2] * w; n += w;
      }
      resolve(`rgb(${Math.round(r / n)},${Math.round(gg / n)},${Math.round(b / n)})`);
    };
    img.onerror = () => resolve("#d8303c");
    img.src = src;
  });
}
