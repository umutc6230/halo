// Raf: notch'a dosya birak; tikla sec (Ac / Metni cikar / Ozetle / Cevir / Sor), cift tikla ac,
// surukle disari birak, sag tikla kaldir. Olculer: docs/nusa-ref/ekranlar/13.
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { app, ask, emit, watch, type ShelfItem } from "../app";
import { call, inTauri } from "../ipc";
import { I } from "../icons";
import type { Notch } from "../notch";
import { S } from "../strings";
import { el, pos } from "./dom";
import type { View } from "./panel";

export const ASSISTANT_TAB = 5;

const size = (b: number) =>
  b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(1)} GB` : b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;

/** Panelde bir sekmeye gecis istegi (panel.ts dinler). */
export function gotoTab(i: number): void {
  window.dispatchEvent(new CustomEvent("halo-goto-tab", { detail: i }));
}

export function shelfView(n: Notch, goTab: () => void): View {
  const root = el("div", "v-shelf");
  const zone = pos(el("div", "sh-zone"), 44, 33.6, 336, 89.6);
  const empty = el("div", "sh-empty");
  empty.innerHTML = `<i>${I.tray}</i><b></b><small></small>`;
  const grid = el("div", "sh-grid");
  const actions = el("div", "sh-actions");
  zone.append(empty, grid, actions);
  const clear = pos(el("button", "pill sm"), 330, 9, 50, 18);
  root.append(zone, clear);
  let over = false;
  let selected: string | null = null;

  const set = (items: ShelfItem[] | undefined) => {
    if (!items) return;
    app.shelf = items;
    if (selected && !items.some((i) => i.name === selected)) selected = null;
    emit("shelf");
  };
  clear.onclick = async () => set(await call<ShelfItem[]>("shelf_clear"));

  const run = async (prompt: string, copy = false) => {
    if (!selected) return;
    const name = selected;
    gotoTab(ASSISTANT_TAB);
    const out = await ask(prompt, [name], "halo-files");
    if (copy && out) navigator.clipboard?.writeText(out).catch(() => {});
  };
  const act = (label: string, fn: () => void) => {
    const b = el("button", "pill sm");
    b.textContent = label;
    b.onclick = (e) => {
      e.stopPropagation();
      fn();
    };
    return b;
  };

  const paint = () => {
    (empty.querySelector("b") as HTMLElement).textContent = over ? S.release : S.dropHere;
    (empty.querySelector("small") as HTMLElement).textContent = S.dropSub;
    clear.textContent = S.clear;
    zone.classList.toggle("over", over);
    const has = app.shelf.length > 0 && !over;
    empty.style.display = has ? "none" : "";
    grid.style.display = has ? "" : "none";
    clear.style.display = app.shelf.length ? "" : "none";
    actions.style.display = selected && has ? "" : "none";
    grid.classList.toggle("with-actions", !!selected);
    actions.replaceChildren(
      act(S.open, () => selected && call("shelf_open", { name: selected })),
      act(S.extract, () => run(S.extractPrompt, true)),
      act(S.summarize, () => run(S.summarizePrompt)),
      act(S.translate, () => run(S.translatePrompt)),
      act(S.ask, () => {
        if (!selected) return;
        window.dispatchEvent(new CustomEvent("halo-assistant-prefill", { detail: { text: S.askPrompt, files: [selected] } }));
        gotoTab(ASSISTANT_TAB);
      }),
    );
    grid.replaceChildren(
      ...app.shelf.slice(0, 8).map((it) => {
        const c = el("div", it.name === selected ? "sh-item sel" : "sh-item");
        c.innerHTML = it.dir ? I.folder : I.file;
        const nm = el("span");
        nm.textContent = it.name;
        const sz = el("small");
        sz.textContent = size(it.size);
        c.append(nm, sz);
        c.title = it.name;
        let down: { x: number; y: number } | null = null;
        let dragged = false;
        c.onpointerdown = (e) => {
          if (e.button === 0) {
            down = { x: e.clientX, y: e.clientY };
            dragged = false;
          }
        };
        c.onpointermove = (e) => {
          // Basili tutup 5 px kaydirinca Windows surukle-birak baslar (Gezgin, masaustu, e-posta).
          if (!down || dragged || !(e.buttons & 1)) return;
          if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) {
            dragged = true;
            call("shelf_drag", { name: it.name });
          }
        };
        c.onpointerup = () => (down = null);
        c.onclick = () => {
          if (dragged) return;
          selected = selected === it.name || it.dir ? null : it.name;
          paint();
        };
        c.ondblclick = () => call("shelf_open", { name: it.name });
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
        // Yeni birakilan dosyayi sec: eylemler hemen gorunsun.
        selected = app.shelf.find((i) => !i.dir)?.name ?? null;
        paint();
      } else {
        over = false;
        paint();
      }
    });
  }
  return { el: root, title: () => [S.shelf] };
}
