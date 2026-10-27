// Panel kabugu (420x140): baslik, sekmeler, oklar, noktalar; sekme gecisi Nusa kayma yayiyla (32 px, 420/41).
import { app, setTab, watch } from "../app";
import { St } from "../geometry";
import { I } from "../icons";
import { layer, type Layer, type Notch } from "../notch";
import { PRESET, spring, step } from "../spring";
import { center, el, pos } from "./dom";

export interface View {
  el: HTMLElement;
  /** [beyaz kisim, renkli kisim, renk] */
  title(): [string, string?, string?];
  shown?(): void;
  frame?(dt: number, n: Notch): void;
  /** false: sekme oklari gizlenir (ornegin ayar sayfasi satirlarin ustune binmesin). */
  nav?(): boolean;
}

const SLIDE = 32;

export function panelLayer(views: View[]): Layer {
  const L = layer("panel", 420, 140, (n) => n.st === St.Panel && !n.wide && !n.about && !n.approving);
  const title = pos(el("div", "p-title"), 14.4, 9.5, 140);
  const box = pos(el("div", "p-views"), 0, 0, 420, 140);
  const prev = center(el("button", "arrow", I.left), 21.6, 69.6, 17, 17);
  const next = center(el("button", "arrow", I.right), 398.4, 69.6, 17, 17);
  const dots = pos(el("div", "dots"), 0, 129, 420, 6);
  L.el.append(box, title, prev, next, dots);
  for (const v of views) {
    v.el.classList.add("view");
    box.append(v.el);
  }
  const dotEls = views.map((_, i) => {
    const d = el("i");
    d.onclick = () => go(i, i > cur ? 1 : -1);
    dots.append(d);
    return d;
  });

  let cur = Math.min(app.settings.tab, views.length - 1);
  let old = -1;
  let dir = 1;
  const slide = spring(0, ...PRESET.slide);

  const paintTitle = () => {
    const [a, b, c] = views[cur].title();
    title.replaceChildren();
    const sa = el("span");
    sa.textContent = a;
    title.append(sa);
    if (b) {
      const sb = el("span");
      sb.textContent = b;
      sb.style.color = c ?? "";
      title.append(sb);
    }
  };
  const go = (i: number, d: number) => {
    const n = (i + views.length) % views.length;
    if (n === cur) return;
    old = cur;
    cur = n;
    dir = d;
    slide.x = SLIDE;
    slide.v = 0;
    setTab(cur);
    views[cur].shown?.();
    paintTitle();
  };
  window.addEventListener("halo-goto-tab", (e) => {
    const i = (e as CustomEvent<number>).detail;
    go(i, i > cur ? 1 : -1);
  });
  prev.onclick = () => go(cur - 1, -1);
  next.onclick = () => go(cur + 1, 1);
  watch("settings", paintTitle);
  watch("assistant", paintTitle);
  window.addEventListener("halo-title", paintTitle);
  paintTitle();
  views[cur].shown?.();

  L.frame = (dt, n) => {
    step(slide, 0, dt, true);
    const k = slide.x / SLIDE; // 1 -> 0
    views.forEach((v, i) => {
      let x = 0;
      let a = 0;
      if (i === cur) {
        x = slide.x * dir;
        a = 1 - 0.5 * k;
      } else if (i === old && k > 0.001) {
        x = -(SLIDE - slide.x) * dir;
        a = k;
      }
      v.el.style.transform = `translateX(${x.toFixed(2)}px)`;
      v.el.style.opacity = a.toFixed(3);
      // "visible"/"auto" yazilmaz: cocuk ogede bu degerler gizli panel katmanini ezip
      // gorunmez sekmeyi tiklanabilir birakir (bildirim butonlarinin onune gecer).
      v.el.style.visibility = a < 0.01 ? "hidden" : "";
      v.el.style.pointerEvents = i === cur ? "" : "none";
    });
    title.style.opacity = (1 - 0.5 * k).toFixed(3);
    const nav = views[cur].nav?.() !== false ? "" : "none";
    prev.style.display = nav;
    next.style.display = nav;
    dotEls.forEach((d, i) => d.classList.toggle("on", i === cur));
    views[cur].frame?.(dt, n);
  };
  return L;
}
