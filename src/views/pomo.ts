// Pomodoro sekmesi. Olculer: docs/nusa-ref/ekranlar/05-06.
import { app, emit, save, watch } from "../app";
import { I } from "../icons";
import { mmss, pomoProgress, pomoSet, pomoToggle, POMO_SEC, type Mode } from "../logic";
import { S } from "../strings";
import { arc, center, el, pos } from "./dom";
import type { View } from "./panel";

export function pomoView(): View {
  const root = el("div", "v-pomo");
  const ring = center(el("div", "pomo-ring"), 79.2, 74.4, 76, 76);
  ring.innerHTML =
    `<svg viewBox="0 0 76 76"><defs><linearGradient id="pg" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="#FC665A"/><stop offset="1" stop-color="#F03648"/></linearGradient></defs>` +
    `<circle cx="38" cy="38" r="31" class="track"/><path class="prog"/></svg><i>${I.stopwatch}</i>`;
  const prog = ring.querySelector(".prog") as SVGPathElement;
  const time = center(el("div", "pomo-time"), 264, 50.4, 120, 36);
  const reset = center(el("button", "circ", I.reset), 328.8, 49.6, 24, 24);
  const label = center(el("div", "pomo-label"), 264, 76.8, 160, 16);
  const mk = (cls: string, icon: string, x0: number, x1: number) => {
    const b = pos(el("button", `pill ${cls}`), x0, 94.4, x1 - x0, 24);
    b.innerHTML = `<i>${icon}</i><span></span>`;
    return b;
  };
  const shortB = mk("", I.coffee, 144, 230);
  const playB = pos(el("button", "pill red"), 238.4, 94.4, 53.6, 24);
  const focusB = mk("", I.target, 300, 386);
  root.append(ring, time, reset, label, shortB, playB, focusB);

  const setMode = (m: Mode) => {
    // Mod degisince sayac durur ve yeni modun suresine doner.
    pomoSet(app.pomo, m);
    save.pomo();
    emit("pomo");
  };
  shortB.onclick = () => setMode(app.pomo.focusCount % 4 === 3 ? "long" : "short");
  focusB.onclick = () => setMode("focus");
  playB.onclick = () => {
    pomoToggle(app.pomo, Date.now());
    save.pomo();
    emit("pomo");
  };
  reset.onclick = () => {
    pomoSet(app.pomo, app.pomo.mode);
    save.pomo();
    emit("pomo");
  };

  const paint = () => {
    const p = app.pomo;
    time.textContent = mmss(p.remaining);
    label.textContent = p.mode === "focus" ? S.focusLabel : p.mode === "long" ? S.longBreakLabel : S.breakLabel;
    (shortB.querySelector("span") as HTMLElement).textContent = p.focusCount % 4 === 3 ? S.longBreak : S.shortBreak;
    (focusB.querySelector("span") as HTMLElement).textContent = S.focusTime;
    shortB.classList.toggle("sel", p.mode !== "focus");
    focusB.classList.toggle("sel", p.mode === "focus" && p.remaining < POMO_SEC.focus);
    playB.innerHTML = p.running ? I.pause : I.play;
    // Halka: dolu baslar, sure azaldikca kisalir.
    prog.setAttribute("d", arc(38, 38, 31, 0, (1 - pomoProgress(p)) * 360));
    ring.classList.toggle("run", p.running);
  };
  watch("pomo", paint);
  watch("settings", paint);
  paint();
  return { el: root, title: () => [S.pomodoro], frame: () => app.pomo.running && paint() };
}
