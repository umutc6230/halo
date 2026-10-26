// Maskot: kapali kapsulde beliren iki goz (nusa.exe FUN_1400394a7 / FUN_140038f0f).
// 15 sn hareketsizlikte belirir, bakinir, uyur ("z"); dokununca uyanir, ^ ^ guler ve el sallar.
import { app } from "../app";
import { St } from "../geometry";
import { blinkFactor, mascotNew, mascotStep, mascotTarget, mascotWake } from "../logic";
import type { Notch } from "../notch";
import { PRESET, spring, step } from "../spring";

const NS = "http://www.w3.org/2000/svg";
const EYE_DX = 11;
const EYE_RX = 4.2;
const EYE_RY = 6.2;

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

export class MascotView {
  private s = mascotNew((Date.now() & 0xffff) + 1);
  private vis = spring(0, ...PRESET.fade);
  private lx = spring(0, ...PRESET.mid);
  private ly = spring(0, ...PRESET.mid);
  private scale = spring(1, ...PRESET.size);
  private smile = spring(0, ...PRESET.size);
  private wave = spring(0, ...PRESET.size);
  private root: SVGSVGElement;
  private eyes: { glow: SVGEllipseElement; eye: SVGEllipseElement; arc: SVGPathElement }[] = [];
  private hand: SVGGElement;
  private z: SVGTextElement;
  private amb: HTMLElement;
  private lastInput = performance.now();
  private testUntil = 0;

  constructor(clip: HTMLElement, private n: Notch) {
    this.root = svgEl("svg", { class: "mascot", width: 640, height: 220, viewBox: "0 0 640 220" });
    const defs = svgEl("defs", {});
    // Hale: acik camgobegi (0.55,0.85,1) %55 -> %60'ta (0.35,0.65,1) %15 -> seffaf.
    const g = svgEl("radialGradient", { id: "eyeGlow" });
    g.append(
      svgEl("stop", { offset: 0, "stop-color": "rgb(140,217,255)", "stop-opacity": 0.55 }),
      svgEl("stop", { offset: 0.6, "stop-color": "rgb(89,166,255)", "stop-opacity": 0.15 }),
      svgEl("stop", { offset: 1, "stop-color": "rgb(77,140,255)", "stop-opacity": 0 }),
    );
    defs.append(g);
    this.root.append(defs);
    for (let i = 0; i < 2; i++) {
      const glow = svgEl("ellipse", { fill: "url(#eyeGlow)" });
      const eye = svgEl("ellipse", { fill: "#fff" });
      // ^ goz: (-4.6,2) -> kontrol (0,-5) -> (4.6,2), 2.4 kalinlikta cizgi.
      const arc = svgEl("path", { d: "M-4.6,2 Q0,-5 4.6,2", fill: "none", stroke: "#fff", "stroke-width": 2.4, "stroke-linecap": "round" });
      this.root.append(glow, eye, arc);
      this.eyes.push({ glow, eye, arc });
    }
    // El: avuc + uc parmak + basparmak (5 elipsin birlesimi).
    this.hand = svgEl("g", { fill: "#fff" });
    for (const [cx, cy, rx, ry] of [
      [0, -4.2, 3.7, 3.3],
      [-2.6, -7.6, 1.3, 1.5],
      [0, -8.5, 1.3, 1.6],
      [2.6, -7.6, 1.3, 1.5],
      [-3.9, -3.2, 1.2, 1.4],
    ]) this.hand.append(svgEl("ellipse", { cx, cy, rx, ry }));
    this.z = svgEl("text", { class: "mascot-z", "text-anchor": "middle" });
    this.z.textContent = "z";
    this.root.append(this.hand, this.z);
    // Site demosu .ambient: notch'un alt %90'i, camgobegi -> civit -> mor, yukari sonen maske.
    this.amb = document.createElement("div");
    this.amb.className = "pet-amb";
    clip.appendChild(this.amb);
    clip.appendChild(this.root);

    window.addEventListener("halo-input", () => this.input());
    window.addEventListener("halo-test-pet", () => {
      this.testUntil = performance.now() + 60_000;
      this.lastInput = 0;
    });
  }

  private canShow(): boolean {
    const n = this.n;
    if (n.st !== St.Idle || n.hover) return false;
    if (performance.now() < this.testUntil) return true;
    const b = app.battery;
    return (
      app.settings.pet && b.has_battery && !b.charging && b.percent >= 21 &&
      !app.media.playing && !app.pomo.running && app.notices.length === 0
    );
  }

  private input(): void {
    this.lastInput = performance.now();
    const c = app.cursor;
    if (mascotWake(this.s, c.x - 320, c.y)) this.scale.v += 9;
  }

  frame(dt: number): void {
    const s = this.s;
    const idle = (performance.now() - this.lastInput) / 1000;
    if (mascotStep(s, dt, this.canShow(), idle)) this.scale.x = 0.9;
    const t = mascotTarget(s);
    step(this.vis, t.vis, dt, true);
    step(this.lx, t.lookX, dt);
    step(this.ly, t.lookY, dt);
    step(this.scale, t.scale, dt);
    step(this.smile, t.smile, dt, true);
    step(this.wave, t.wave, dt, true);
    const vis = Math.min(Math.max(this.vis.x, 0), 1);
    this.n.mascotVis = vis;
    const alpha = vis * t.alpha;
    this.root.style.display = alpha < 0.01 ? "none" : "";
    this.amb.style.opacity = (alpha * 0.9).toFixed(3);
    if (alpha < 0.01) return;
    const nw = this.n.right - this.n.left;
    this.amb.style.left = `${this.n.left}px`;
    this.amb.style.width = `${nw}px`;
    this.amb.style.top = `${this.n.hNow * 0.1}px`;
    this.amb.style.height = `${this.n.hNow * 0.9}px`;
    this.amb.style.backgroundPosition = `${(Math.sin(s.T * 0.9) * 12).toFixed(2)}% 0`;

    const cx = 320;
    const cy = this.n.hNow / 2;
    const smile = Math.min(Math.max(this.smile.x, 0), 1);
    const ry = Math.max(Math.max(this.scale.x, 0) * EYE_RY * blinkFactor(s), 0.9);
    const open = Math.min(ry / EYE_RY, 1);
    this.eyes.forEach((e, i) => {
      const ex = cx + (i ? EYE_DX : -EYE_DX) + this.lx.x;
      const ey = cy + this.ly.x;
      e.glow.setAttribute("cx", ex.toFixed(2));
      e.glow.setAttribute("cy", ey.toFixed(2));
      e.glow.setAttribute("rx", (2.4 * EYE_RX).toFixed(2));
      e.glow.setAttribute("ry", (2 + 1.9 * ry).toFixed(2));
      e.glow.setAttribute("opacity", ((open * 0.65 + 0.35) * alpha).toFixed(3));
      e.eye.setAttribute("cx", ex.toFixed(2));
      e.eye.setAttribute("cy", ey.toFixed(2));
      e.eye.setAttribute("rx", String(EYE_RX));
      e.eye.setAttribute("ry", ry.toFixed(2));
      e.eye.setAttribute("opacity", (smile < 0.99 ? (1 - smile) * alpha : 0).toFixed(3));
      e.arc.setAttribute("transform", `translate(${ex.toFixed(2)},${ey.toFixed(2)}) scale(${(smile * 0.2 + 0.8).toFixed(3)})`);
      e.arc.setAttribute("opacity", (smile > 0.01 ? smile * alpha : 0).toFixed(3));
    });

    const wave = Math.min(Math.max(this.wave.x, 0), 1);
    if (wave > 0.01) {
      const ang = 20 * Math.sin(s.T * 10);
      const hy = cy + 9 + 13 * (1 - wave);
      this.hand.setAttribute("transform", `translate(${cx + 27},${hy.toFixed(2)}) rotate(${ang.toFixed(2)}) scale(${(wave * 0.3 + 0.7).toFixed(3)})`);
      this.hand.setAttribute("opacity", (alpha * wave).toFixed(3));
    } else this.hand.setAttribute("opacity", "0");

    let zo = 0;
    if (s.m === 2) {
      const ph = s.T % 4;
      if (ph < 1.4) {
        const p = ph / 1.4;
        zo = alpha * 0.7 * Math.sin(Math.PI * p);
        this.z.setAttribute("x", (cx + 6 * p + 22).toFixed(2));
        this.z.setAttribute("y", (cy - 8 * p + 3).toFixed(2));
      }
    }
    this.z.setAttribute("opacity", zo.toFixed(3));
  }
}
