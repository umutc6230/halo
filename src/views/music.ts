// Muzik sekmesi (420) ve sarki sozu paneli (520). Olculer: docs/nusa-ref/ekranlar/01-03.
import { app, mediaPos, watch } from "../app";
import { call } from "../ipc";
import { St } from "../geometry";
import { I } from "../icons";
import { lineAt, mmss } from "../logic";
import { layer, type Layer, type Notch } from "../notch";
import { PRESET, spring, step } from "../spring";
import { S } from "../strings";
import { center, dominant, el, pos } from "./dom";
import type { View } from "./panel";

interface Player {
  root: HTMLElement;
  update(): void;
  frame(): void;
}

/** Kapak + baslik + zaman + kontroller; iki yerlesimde ortak. */
function player(g: {
  art: [number, number];
  text: number;
  textW: number;
  elapsedX: number;
  bar: [number, number];
  remainEnd: number;
  ctrl: [number, number, number, number];
}, onLyrics: () => void): Player {
  const root = el("div", "player");
  const art = pos(el("div", "art"), g.art[0], g.art[1], 62, 62);
  const img = el("img");
  img.alt = "";
  const ph = el("i", "", I.note);
  art.append(img, ph);
  const title = pos(el("div", "m-title"), g.text, 37, g.textW);
  const sub = pos(el("div", "m-sub"), g.text, 55, g.textW);
  const elapsed = pos(el("div", "m-time"), g.elapsedX, 84);
  const remain = pos(el("div", "m-time right"), g.remainEnd - 60, 84, 60);
  const bar = pos(el("div", "m-bar"), g.bar[0], 90.5, g.bar[1] - g.bar[0], 4);
  const fill = el("div", "fill");
  bar.append(fill);
  const lyr = center(el("button", "ic lyr", I.quote), g.ctrl[0], 117.6, 24, 24);
  const prev = center(el("button", "ic", I.prev), g.ctrl[1], 117.6, 24, 24);
  const play = center(el("button", "ic big", I.play), g.ctrl[2], 117.6, 28, 28);
  const next = center(el("button", "ic", I.next), g.ctrl[3], 117.6, 24, 24);
  root.append(art, title, sub, elapsed, remain, bar, lyr, prev, play, next);
  lyr.onclick = onLyrics;
  prev.onclick = () => call("media_control", { action: "prev" });
  next.onclick = () => call("media_control", { action: "next" });
  play.onclick = () => call("media_control", { action: "toggle" });

  const update = () => {
    const m = app.media;
    root.classList.toggle("empty", !m.active);
    title.textContent = m.active ? m.title || "—" : S.noMedia;
    title.style.top = m.active ? "37px" : "38px";
    sub.textContent = m.active ? [m.artist, m.album].filter(Boolean).join(" - ") : "";
    if (m.art) img.src = m.art;
    art.classList.toggle("has", !!m.art && m.active);
    play.innerHTML = m.playing ? I.pause : I.play;
    lyr.classList.toggle("dim", app.lyricsState !== "ok");
  };
  const frame = () => {
    const m = app.media;
    const p = m.active ? mediaPos() : 0;
    const d = m.active ? m.duration : 0;
    elapsed.textContent = mmss(p);
    remain.textContent = `-${mmss(Math.max(d - p, 0))}`;
    fill.style.width = d > 0 ? `${((p / d) * 100).toFixed(2)}%` : "0%";
  };
  watch("media", update);
  watch("lyrics", update);
  watch("settings", update);
  update();
  return { root, update, frame };
}

export function musicView(n: Notch): View {
  const root = el("div", "v-music");
  const p = player(
    { art: [44, 12], text: 121.6, textW: 260, elapsedX: 44, bar: [96, 316.8], remainEnd: 374.4, ctrl: [73.6, 161.6, 209.6, 256] },
    () => {
      if (app.lyricsState === "ok") n.wide = true;
    },
  );
  const eq = pos(el("div", "eq"), 386, 10, 18, 14);
  for (let i = 0; i < 4; i++) eq.append(el("i"));
  root.append(p.root, eq);
  let ph = 0;
  return {
    el: root,
    title: () => [""],
    frame: (dt) => {
      p.frame();
      const on = app.media.playing;
      eq.style.opacity = on ? "1" : "0";
      ph += dt * (on ? 9 : 0);
      [...eq.children].forEach((b, i) => {
        const v = on ? 0.35 + 0.65 * Math.abs(Math.sin(ph * (0.7 + i * 0.23) + i * 1.7)) : 0.3;
        (b as HTMLElement).style.transform = `scaleY(${v.toFixed(3)})`;
      });
    },
  };
}

export function lyricsLayer(n: Notch): Layer {
  const L = layer("lyrics", 520, 140, (x) => x.st === St.Panel && x.wide && !x.about && !x.approving);
  const glow = el("div", "glow big");
  const p = player(
    { art: [22.4, 12], text: 100, textW: 140, elapsedX: 25.6, bar: [76, 184], remainEnd: 236, ctrl: [52.8, 92, 130.4, 170.4] },
    () => (n.wide = false),
  );
  const div = pos(el("div", "vdiv"), 252, 26, 1, 88);
  const col = pos(el("div", "lyr-col"), 264, 0, 244, 140);
  const list = el("div", "lyr-list");
  col.append(list);
  L.el.append(glow, p.root, div, col);
  let rendered = "";
  let lines: HTMLElement[] = [];
  const scroll = spring(0, ...PRESET.slide);
  let cur = -2;

  const build = () => {
    const key = app.lyricsKey + app.lyrics.length;
    if (key === rendered) return;
    rendered = key;
    list.replaceChildren();
    if (app.lyricsState !== "ok") {
      const m = el("div", "lyr-line");
      m.textContent = app.lyricsState === "loading" ? S.loadingLyrics : S.noLyrics;
      list.append(m);
      lines = [m];
      return;
    }
    lines = app.lyrics.map((l) => {
      const d = el("div", "lyr-line");
      d.textContent = l.text;
      list.append(d);
      return d;
    });
    cur = -2;
  };
  watch("lyrics", build);
  watch("media", async () => {
    if (app.media.art) glow.style.setProperty("--g", await dominant(app.media.art));
    if (!app.media.active) n.wide = false;
  });
  build();

  L.frame = (dt) => {
    p.frame();
    if (app.lyricsState !== "ok" || !lines.length) return;
    const i = Math.max(lineAt(app.lyrics, mediaPos() + 0.25), 0);
    if (i !== cur) {
      lines[cur]?.classList.remove("on");
      lines[i]?.classList.add("on");
      cur = i;
    }
    const target = 62 - (lines[i].offsetTop + lines[i].offsetHeight / 2);
    step(scroll, target, dt);
    list.style.transform = `translateY(${scroll.x.toFixed(2)}px)`;
  };
  return L;
}
