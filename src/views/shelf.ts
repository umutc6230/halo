// Raf sekmesi: notch'a dosya birak, tikla ac, sag tikla kaldir. Olculer: docs/nusa-ref/ekranlar/13.
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { app, emit, watch, type ShelfItem } from "../app";
import { call, inTauri } from "../ipc";
import { I } from "../icons";
import type { Notch } from "../notch";
import { S } from "../strings";
import { el, pos } from "./dom";
import type { View } from "./panel";

const size = (b: number) =>
  b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(1)} GB` : b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;

export function shelfView(n: Notch, goTab: () => void): View {
  const root = el("div", "v-shelf");
  const zone = pos(el("div", "sh-zone"), 44, 33.6, 336, 89.6);
  const empty = el("div", "sh-empty");
  empty.innerHTML = `<i>${I.tray}</i><b></b><small></small>`;
  const grid = el("div", "sh-grid");
  zone.append(empty, grid);
  const clear = pos(el("button", "pill sm"), 330, 9, 50, 18);
  root.append(zone, clear);
  let over = false;

  const set = (items: ShelfItem[] | undefined) => {
    if (!items) return;
    app.shelf = items;
    emit("shelf");
  };
  clear.onclick = async () => set(await call<ShelfItem[]>("shelf_clear"));

  const paint = () => {
    (empty.querySelector("b") as HTMLElement).textContent = over ? S.release : S.dropHere;
    (empty.querySelector("small") as HTMLElement).textContent = S.dropSub;
    clear.textContent = S.clear;
    zone.classList.toggle("over", over);
    const has = app.shelf.length > 0 && !over;
    empty.style.display = has ? "none" : "";
    grid.style.display = has ? "" : "none";
    clear.style.display = app.shelf.length ? "" : "none";
    grid.replaceChildren(
      ...app.shelf.slice(0, 8).map((it) => {
        const c = el("div", "sh-item");
        c.innerHTML = it.dir ? I.folder : I.file;
        const nm = el("span");
        nm.textContent = it.name;
        const sz = el("small");
        sz.textContent = size(it.size);
        c.append(nm, sz);
        c.title = it.name;
        c.onclick = () => call("shelf_open", { name: it.name });
        c.oncontextmenu = async (e) => {
          e.preventDefault();
          set(await call<ShelfItem[]>("shelf_remove", { name: it.name }));
        };
        return c;
      }),
    );
  };
  watch("shelf", paint);
  watch("settings", paint);
  paint();

  if (inTauri) {
    getCurrentWebviewWindow().onDragDropEvent(async (e) => {
      const t = e.payload.type;
      if (t === "enter" || t === "over") {
        if (!over) {
          over = true;
          goTab();
          n.openPanel();
          paint();
        }
      } else if (t === "drop") {
        over = false;
        set(await call<ShelfItem[]>("shelf_add", { paths: e.payload.paths }));
      } else {
        over = false;
        paint();
      }
    });
  }
  return { el: root, title: () => [S.shelf] };
}
