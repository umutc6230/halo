// Kapali kapsul ile panel arasinda paylasilan ust satir: sarj halkasi, tarih, saat (+ pomodoro kuresi).
// Nusa'daki gibi acilirken ogeler yer degistirir; ayri katman degil, notch kenarlarina gore konumlanir.
import { app, watch } from "../app";
import { St } from "../geometry";
import { I } from "../icons";
import { call } from "../ipc";
import { pomoProgress } from "../logic";
import { clock, dateLabel } from "../strings";
import type { Notch } from "../notch";
import { WIN_W } from "../notch";
import { arc, el, lerp } from "./dom";

const RING_D = 18;

export class Header {
  root = el("div", "hdr");
  private ring = el("div", "ring");
  private date = el("div", "hdr-date");
  private time = el("div", "hdr-time");
  private ball = el("div", "pomo-ball");
  private bars = el("div", "idle-bars");
  private barLv = [0, 0, 0, 0, 0];
  private peakOn = false;
  private ringSvg: SVGPathElement;
  private ballWave: SVGPathElement;
  private phase = 0;

  constructor(clip: HTMLElement) {
    this.ring.innerHTML =
      `<svg viewBox="0 0 18 18"><circle cx="9" cy="9" r="7.6" class="track"/><path class="lvl"/></svg>` + `<i>${I.bolt}</i>`;
    this.ringSvg = this.ring.querySelector(".lvl") as SVGPathElement;
    this.ball.innerHTML = `<svg viewBox="0 0 20 20"><defs><clipPath id="ballc"><circle cx="10" cy="10" r="9"/></clipPath></defs>` +
      `<circle cx="10" cy="10" r="9.3" class="shell"/><g clip-path="url(#ballc)"><path class="wave"/></g><circle cx="10" cy="10" r="9" class="gloss"/></svg>`;
    this.ballWave = this.ball.querySelector(".wave") as SVGPathElement;
    for (let i = 0; i < 5; i++) this.bars.append(el("i"));
    this.root.append(this.ring, this.date, this.time, this.ball, this.bars);
    clip.appendChild(this.root);
    watch("battery", () => this.text());
    watch("settings", () => this.text());
    this.text();
  }

  private text(): void {
    const d = new Date();
    this.date.textContent = dateLabel(d);
    this.time.textContent = clock(d);
    const b = app.battery;
    const pct = b.has_battery ? b.percent : 100;
    this.ringSvg.setAttribute("d", arc(9, 9, 7.6, 0, (pct / 100) * 360));
    const color = b.charging ? "#1EFC54" : pct <= 20 ? "#FC4E4E" : "#FEFEFE";
    this.ring.style.setProperty("--c", color);
    this.ring.classList.toggle("charging", b.charging);
  }

  frame(dt: number, n: Notch): void {
    // Panel (sarki sozu ve hakkinda haric), kapsul ve yaklasma durumlarinda gorunur.
    const show =
      !n.approving && (n.st === St.Idle || n.st === St.Peek || (n.st === St.Panel && !n.wide && !n.about));
    const a = show ? Math.min(Math.max((n.hNow - 14) / 12, 0), 1) * (1 - n.mascotVis) : 0;
    this.root.style.opacity = a.toFixed(3);
    this.root.style.visibility = a < 0.01 ? "hidden" : "visible";
    if (a < 0.01) return;

    // t: 0 kapsul .. 1 panel. Panel geometrisi 420 genislige gore olculdu (NUSA-MOTION.md).
    const t = n.open;
    const left = n.left;
    const w = WIN_W - 2 * left;
    const rcx = lerp(left + 21, left + (w / 420) * 145.2, t);
    const rcy = lerp(n.hNow / 2, 17.6, t);
    this.ring.style.transform = `translate(${rcx - RING_D / 2}px, ${rcy - RING_D / 2}px)`;

    const tw = this.time.offsetWidth;
    const tx = lerp(WIN_W / 2 - tw / 2, left + (w / 420) * 269.6, t);
    const ty = lerp(n.hNow / 2, 17.6, t);
    const fs = lerp(16, 12, t);
    this.time.style.fontSize = `${fs}px`;
    this.time.style.transform = `translate(${tx}px, ${ty - fs * 0.48}px)`;

    this.date.style.opacity = Math.min(Math.max((t - 0.35) / 0.5, 0), 1).toFixed(3);
    this.date.style.transform = `translate(${left + (w / 420) * 164}px, ${17.6 - 8.2}px)`;

    // Muzik calarken (soz yokken) kapsulun saginda canli ses dalgasi (site: .bars, x=131).
    const wave = app.media.playing && !app.pomo.running && t < 0.5;
    if (wave !== this.peakOn) {
      this.peakOn = wave;
      call("set_peak", { on: wave });
    }
    this.bars.style.opacity = wave ? String(1 - t * 2) : "0";
    if (wave) {
      this.phase += dt;
      const p = Math.min(app.peak * 1.6, 1);
      [...this.bars.children].forEach((b, i) => {
        const tgt = 0.3 + 0.7 * p * (0.55 + 0.45 * Math.abs(Math.sin(this.phase * (5 + i * 1.7) + i)));
        this.barLv[i] += (tgt - this.barLv[i]) * Math.min(dt * 18, 1);
        (b as HTMLElement).style.transform = `scaleY(${this.barLv[i].toFixed(3)})`;
      });
      this.bars.style.transform = `translate(${WIN_W - left - 19 - 9}px, ${n.hNow / 2 - 7}px)`;
    }

    // Pomodoro kuresi: sayac calisirken kapsulun sagina eklenir.
    const ballOn = app.pomo.running && t < 0.5;
    this.ball.style.opacity = ballOn ? String(1 - t * 2) : "0";
    if (ballOn) {
      this.phase += dt * 2.4;
      const fill = pomoProgress(app.pomo);
      const lvl = 19 - fill * 18;
      let d = `M0,${lvl}`;
      for (let x = 0; x <= 20; x += 2) d += ` L${x},${(lvl + Math.sin(this.phase + x * 0.55) * 1.2).toFixed(2)}`;
      this.ballWave.setAttribute("d", `${d} L20,20 L0,20 Z`);
      this.ball.style.transform = `translate(${WIN_W - left - 18 - 9.5}px, ${n.hNow / 2 - 9.5}px)`;
    }
  }
}
