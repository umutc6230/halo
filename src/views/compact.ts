// Kapali haller: soz seridi (300x34), bildirim balonu (310x60), HUD (320x36).
import { app, dismiss, mediaPos, watch, type Notice } from "../app";
import { St } from "../geometry";
import { I } from "../icons";
import { lineAt } from "../logic";
import { layer, type Layer } from "../notch";
import { PRESET, spring, step } from "../spring";
import { lang, S } from "../strings";
import { center, dominant, el, pos } from "./dom";

// ---------- soz seridi ----------
export function tickerLayer(): Layer {
  const L = layer("ticker", 300, 34, (n) => n.st === St.Ticker);
  const glow = el("div", "glow");
  const icon = center(el("i", "tk-icon", I.note), 24, 17, 16, 16);
  const lane = pos(el("div", "tk-lane"), 40, 0, 248, 34);
  const a = el("div", "tk-line");
  const b = el("div", "tk-line");
  lane.append(a, b);
  L.el.append(glow, icon, lane);
  let cur = a;
  let old = b;
  let idx = -2;
  const enter = spring(0, ...PRESET.slide); // 1 -> 0: yeni satir asagidan gelir
  const leave = spring(1, ...PRESET.fade);

  watch("media", async () => {
    if (app.media.art) glow.style.setProperty("--g", await dominant(app.media.art));
  });
  const text = (): string => {
    if (app.lyricsState === "ok") {
      const i = lineAt(app.lyrics, mediaPos() + 0.25);
      return i >= 0 ? app.lyrics[i].text : "♪";
    }
    return [app.media.title, app.media.artist].filter(Boolean).join(" - ");
  };
  L.frame = (dt) => {
    const i = app.lyricsState === "ok" ? lineAt(app.lyrics, mediaPos() + 0.25) : -1;
    if (i !== idx || cur.textContent === "") {
      idx = i;
      const t = text();
      if (t !== cur.textContent) {
        [cur, old] = [old, cur];
        cur.textContent = t;
        enter.x = 1;
        enter.v = 0;
        leave.x = 1;
        leave.v = 0;
      }
    }
    step(enter, 0, dt, true);
    step(leave, 0, dt, true);
    cur.style.transform = `translateY(${(enter.x * 9).toFixed(2)}px)`;
    cur.style.opacity = (1 - enter.x).toFixed(3);
    old.style.transform = `translateY(${(-(1 - leave.x) * 9).toFixed(2)}px)`;
    old.style.opacity = (leave.x * 0.85).toFixed(3);
  };
  return L;
}

// ---------- bildirim balonu ----------
// Ikon: ripple (nusa.exe FUN_14004347b: 3 halka 14->29 px, 1.35 sn dongu, 0.45 sn kayma, 1.6 cizgi;
// ilk 0.6 sn zil gibi sallanir) ya da ring (site demosu pk-ring: r=11, 5 kalinlik, 1 sn dolum, 0.35 sn gecikme).
const RIP_PERIOD = 1.35;
const RIP_GAP = 0.45;
const RIP_OFFSET = 0.3;
const RING_C = 2 * Math.PI * 11;

export function bubbleLayer(): Layer {
  const L = layer("bubble", 310, 60, (n) => n.st === St.Bubble && app.voice.phase === "idle");
  const icoBox = center(el("div", "bb-ico"), 35, 30, 60, 60);
  icoBox.innerHTML =
    `<svg class="bb-rip" viewBox="0 0 60 60"><circle cx="30" cy="30"/><circle cx="30" cy="30"/><circle cx="30" cy="30"/></svg>` +
    `<svg class="bb-ring2" viewBox="0 0 60 60"><circle class="track" cx="30" cy="30" r="11"/>` +
    `<circle class="arc" cx="30" cy="30" r="11" stroke-dasharray="${RING_C.toFixed(2)}" stroke-dashoffset="${RING_C.toFixed(2)}"/></svg><i></i>`;
  const rips = [...icoBox.querySelectorAll(".bb-rip circle")] as SVGCircleElement[];
  const arc = icoBox.querySelector(".arc") as SVGCircleElement;
  const glyph = icoBox.querySelector("i") as HTMLElement;
  const title = pos(el("div", "bb-title"), 69.6, 13, 104);
  const sub = pos(el("div", "bb-sub"), 69.6, 33, 104);
  const btns = pos(el("div", "bb-btns"), 168, 16, 134, 30);
  L.el.append(icoBox, title, sub, btns);
  let shown: Notice | null = null;
  let left = 0;
  let T = 0;

  const render = () => {
    const n = app.notices[app.notices.length - 1] ?? null;
    if (n === shown) return;
    shown = n;
    if (!n) return;
    left = n.ttl;
    T = 0;
    const style = n.style ?? "ripple";
    icoBox.dataset.style = style;
    icoBox.style.setProperty("--c", n.color);
    icoBox.style.setProperty("--l", n.light ?? n.color);
    glyph.innerHTML = (I as Record<string, string>)[n.icon] ?? I.bell;
    // Halka: once bos, 0.35 sn sonra hedefe dolar (CSS gecisi).
    arc.style.transition = "none";
    arc.setAttribute("stroke-dashoffset", RING_C.toFixed(2));
    void arc.getBoundingClientRect();
    arc.style.transition = "";
    arc.setAttribute("stroke-dashoffset", (RING_C * (1 - Math.min(Math.max(n.ring ?? 1, 0), 1))).toFixed(2));
    title.textContent = n.title;
    sub.textContent = n.sub;
    btns.replaceChildren(
      ...n.actions.map((a) => {
        const b = el("button", a.primary ? "pill primary" : "pill");
        b.textContent = a.label;
        b.style.setProperty("--c", n.color);
        b.style.setProperty("--l", n.light ?? n.color);
        b.onclick = (e) => {
          e.stopPropagation();
          a.run();
        };
        return b;
      }),
    );
  };
  watch("notice", render);
  L.frame = (dt, n) => {
    if (!shown) return;
    T += dt;
    if ((shown.style ?? "ripple") === "ripple") {
      rips.forEach((c, i) => {
        const ph = T - RIP_OFFSET - i * RIP_GAP;
        if (ph < 0) return void (c.style.opacity = "0");
        const f = (ph % RIP_PERIOD) / RIP_PERIOD;
        const e = 1 - (1 - f) ** 3;
        c.setAttribute("r", (14 + 15 * e).toFixed(2));
        // CSS opacity, SVG niteligini ezer: stil olarak verilmeli.
        c.style.opacity = ((1 - e) * 0.8).toFixed(3);
      });
      const ring = T % RIP_PERIOD;
      const ang = ring < 0.6 ? 14 * Math.sin((ring / 0.6) * Math.PI * 3) * (1 - ring / 0.6) : 0;
      glyph.style.transform = `rotate(${ang.toFixed(2)}deg)`;
    } else glyph.style.transform = "";
    if (shown.ttl <= 0) return;
    if (n.hover && n.st === St.Bubble) return; // ustundeyken sure durur
    left -= dt;
    if (left <= 0) dismiss(shown.key);
  };
  return L;
}

// ---------- HUD ----------
const LANG_NAMES = new Map<string, string>();
function langName(loc: string): string {
  if (!LANG_NAMES.has(loc)) {
    let name = loc;
    try {
      name = new Intl.DisplayNames([lang()], { type: "language" }).of(loc) ?? loc;
    } catch {
      /* bilinmeyen kod: oldugu gibi */
    }
    LANG_NAMES.set(loc, name.charAt(0).toLocaleUpperCase() + name.slice(1));
  }
  return LANG_NAMES.get(loc)!;
}

export function hudLayer(): Layer {
  const L = layer("hud", 320, 36, (n) => n.st === St.Hud);
  const icon = center(el("i", "hud-icon"), 24, 18, 18, 18);
  const bar = pos(el("div", "hud-bar"), 50, 15.5, 246, 5);
  const fill = el("div", "fill");
  bar.append(fill);
  const label = pos(el("div", "hud-label"), 50, 9, 190);
  const state = pos(el("div", "hud-state"), 196, 9, 100);
  L.el.append(icon, bar, label, state);
  const lvl = spring(0, ...PRESET.slide);
  watch("hud", () => {
    const kind = app.hud?.kind;
    const vol = kind === "volume";
    bar.style.display = vol ? "" : "none";
    label.style.display = state.style.display = vol ? "none" : "";
    if (vol) icon.innerHTML = app.volume.muted || app.volume.level < 0.005 ? I.mute : I.speaker;
    else if (kind === "lang") {
      icon.innerHTML = I.keyboard;
      label.textContent = langName(app.kbd);
      state.textContent = (app.kbd.split("-")[0] || "").toUpperCase();
    } else {
      icon.innerHTML = I.caps;
      label.textContent = S.capsLock;
      state.textContent = app.caps ? S.on : S.off;
    }
  });
  L.frame = (dt) => {
    step(lvl, app.volume.muted ? 0 : app.volume.level, dt);
    fill.style.width = `${(Math.min(Math.max(lvl.x, 0), 1) * 100).toFixed(2)}%`;
  };
  return L;
}

// ---------- ses karti ----------
// Dinlerken mikrofon seviyesi, konusurken cikis seviyesiyle nabiz atan kure (maskot renkleri),
// durum basligi, son cumle/yazi ve canli cubuklar. Tiklayinca dinlemeyi bitirir / susar.
export function voiceLayer(outLevel: () => number, toggle: () => void): Layer {
  const L = layer("voice", 310, 60, (n) => n.st === St.Bubble && app.voice.phase !== "idle");
  const orb = center(el("div", "vc-orb"), 35, 30, 34, 34);
  const glyph = el("i");
  orb.append(glyph);
  const title = pos(el("div", "bb-title"), 69.6, 13, 170);
  const sub = pos(el("div", "bb-sub"), 69.6, 33, 170);
  const bars = pos(el("div", "vc-bars"), 252, 16, 42, 28);
  for (let i = 0; i < 5; i++) bars.append(el("i"));
  L.el.append(orb, title, sub, bars);
  L.el.onclick = () => toggle();
  const lv = [0, 0, 0, 0, 0];
  let T = 0;
  let shown = "";
  const titles = (): Record<string, string> => ({
    listening: S.vListening, transcribing: S.vTranscribing, thinking: S.vThinking, speaking: S.vSpeaking, info: S.assistant,
  });
  L.frame = (dt) => {
    const p = app.voice.phase;
    if (p === "idle") return;
    T += dt;
    if (shown !== p) {
      shown = p;
      glyph.innerHTML = p === "listening" ? I.mic : p === "speaking" ? I.note : p === "info" ? I.spark : "";
      orb.dataset.phase = p;
    }
    title.textContent = titles()[p] ?? "";
    sub.textContent = app.tool && p === "thinking" ? `${S.toolNames[app.tool.split(",")[0].trim()] ?? app.tool}…` : app.voice.text;
    const level = p === "listening" ? app.voice.level : p === "speaking" ? outLevel() : 0;
    const idleWave = p === "transcribing" || p === "thinking" ? 0.25 + 0.2 * Math.sin(T * 5) : 0;
    [...bars.children].forEach((b, i) => {
      const wob = 0.55 + 0.45 * Math.abs(Math.sin(T * (6 + i * 1.9) + i));
      const tgt = Math.max(0.18, Math.min(1, level * 1.4 * wob + (idleWave ? idleWave * (0.6 + 0.4 * Math.sin(T * 4 + i)) : 0)));
      lv[i] += (tgt - lv[i]) * Math.min(dt * 16, 1);
      (b as HTMLElement).style.transform = `scaleY(${lv[i].toFixed(3)})`;
    });
    const pulse = 1 + Math.min(level, 1) * 0.28 + (idleWave ? 0.06 * Math.sin(T * 5) : 0);
    orb.style.transform = `scale(${pulse.toFixed(3)})`;
  };
  return L;
}
