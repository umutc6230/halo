// Notch motoru: durum makinesi, yay fizigi, sekil, katmanlar, hover ve hit alani.
import { app, dismiss, emit, watch } from "./app";
import { St, hitBox, jelly, shape, targetSize, transitionPreset } from "./geometry";
import { call, on } from "./ipc";
import { PRESET, spring, step, type Spring } from "./spring";

export const WIN_W = 640;
export const WIN_H = 220;
const CX = WIN_W / 2;

export interface Layer {
  el: HTMLElement;
  w: number;
  h: number;
  alpha: Spring;
  /** Bu katman su an gorunmeli mi. */
  want(n: Notch): boolean;
  frame?(dt: number, n: Notch): void;
}

export class Notch {
  st: St = St.Idle;
  w = spring(150, ...PRESET.size);
  h = spring(30, ...PRESET.size);
  p = spring(0, ...PRESET.jelly); // jole
  wide = false; // sarki sozu paneli (520)
  about = false;
  hover = false;
  keepOpen = false; // metin girisi vb.
  layers: Layer[] = [];
  open = 0; // 0 kapali .. 1 panel (sekil t degeri)
  mascotVis = 0; // maskot gorunurken kapsuldeki saat/sarj soner
  left = CX - 75;
  right = CX + 75;
  hNow = 30;
  private path: SVGPathElement;
  private shade: HTMLElement;
  private clip: HTMLElement;
  private peekTimer = 0;
  private lastHit = "";
  private hit = { x: 0, y: 0, w: 0, h: 0 };
  private last = 0;

  constructor(root: HTMLElement) {
    this.path = root.querySelector("#shape path") as SVGPathElement;
    this.shade = root.querySelector("#shade") as HTMLElement;
    // Acilis "pop"u (nusa.exe tek seferlik bayrak): cizgiden sekerek acilir; c 9, hiz tekmesi 260/70.
    this.w.x = 44;
    this.h.x = 4;
    this.w.k = this.h.k = PRESET.pop[0];
    this.w.c = this.h.c = PRESET.pop[1];
    this.w.v = 260;
    this.h.v = 70;
    this.clip = root.querySelector("#clip") as HTMLElement;
    on<{ x: number; y: number }>("halo://cursor", (c) => this.cursor(c.x, c.y));
    for (const k of ["notice", "hud", "fullscreen", "settings", "media", "lyrics"] as const) watch(k, () => this.settle());
    window.addEventListener("halo-about", () => this.showAbout());
    watch("approval", () => {
      clearTimeout(this.peekTimer);
      if (this.approving) this.openPanel();
      else this.settle();
    });
    if (this.approving) this.openPanel();
  }

  private hooks: ((dt: number, n: Notch) => void)[] = [];

  /** Katman olmayan ama her karede notch geometrisine gore cizilen ogeler (ortak baslik). */
  onFrame(cb: (dt: number, n: Notch) => void): void {
    this.hooks.push(cb);
  }

  add(layer: Layer): void {
    layer.el.style.width = `${layer.w}px`;
    layer.el.style.height = `${layer.h}px`;
    this.clip.appendChild(layer.el);
    this.layers.push(layer);
  }

  set(next: St): void {
    if (this.approving) next = St.Panel;
    if (next === this.st) return;
    const [k, c] = transitionPreset(this.st, next);
    this.w.k = this.h.k = k;
    this.w.c = this.h.c = c;
    if (next === St.Bubble || next === St.Hud) this.p.v += 7.7;
    this.st = next;
  }

  hudActive(): boolean {
    return !!app.hud && performance.now() < app.hud.until;
  }

  base(): St {
    if (this.approving) return St.Panel;
    if (app.voice.phase !== "idle") return St.Bubble; // sesli asistan karti
    if (app.notices.length) return St.Bubble;
    if (this.hudActive()) return St.Hud;
    if (app.fullscreen) return St.Line;
    if (app.media.active && app.media.playing && app.lyricsState === "ok") return St.Ticker;
    return app.settings.minimal ? St.Line : St.Idle;
  }

  /** Hover yokken olmasi gereken duruma gecer. */
  settle(): void {
    if (this.approving) return this.openPanel();
    if (this.hover && (this.st === St.Panel || this.st === St.Peek)) {
      // Panel acikken gelen bildirim paneli bozmaz; kapaninca gosterilir.
      return;
    }
    if (this.keepOpen && this.st === St.Panel) return;
    if (this.about && this.st === St.Panel) return;
    this.set(this.base());
  }

  openPanel(): void {
    clearTimeout(this.peekTimer);
    this.set(St.Panel);
  }

  showAbout(): void {
    this.about = true;
    this.openPanel();
    window.setTimeout(() => {
      if (!this.hover) this.closeAbout();
    }, 8000);
  }

  closeAbout(): void {
    this.about = false;
    this.settle();
  }

  private cursor(x: number, y: number): void {
    const r = this.hit;
    const inside = x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
    if (this.approving) {
      this.hover = inside;
      return;
    }
    if (inside && !this.hover) {
      this.hover = true;
      if (this.st === St.Bubble) return; // bildirim butonlari tiklanabilsin
      this.set(St.Peek);
      clearTimeout(this.peekTimer);
      this.peekTimer = window.setTimeout(() => this.hover && this.openPanel(), 250);
    } else if (!inside && this.hover) {
      this.hover = false;
      clearTimeout(this.peekTimer);
      if (this.keepOpen) return;
      if (this.about) this.about = false;
      this.set(this.base());
    }
  }

  start(): void {
    const loop = (ts: number) => {
      const dt = this.last ? (ts - this.last) / 1000 : 1 / 60;
      this.last = ts;
      this.frame(dt);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private fpsN = 0;
  private fpsT = 0;

  private frame(dt: number): void {
    if (import.meta.env.DEV) {
      this.fpsN++;
      this.fpsT += dt;
      if (this.fpsT >= 2) {
        call("debug_log", { msg: `fps=${(this.fpsN / this.fpsT).toFixed(1)}` });
        this.fpsN = 0;
        this.fpsT = 0;
      }
    }
    // Sureli durumlar (HUD) kendiliginden biter.
    if (this.st === St.Hud && !this.hudActive()) this.settle();
    else if (!this.hover && this.st !== this.base() && this.st !== St.Panel) this.settle();

    const tgt = targetSize(this.st, this.wide && !this.approving && this.st === St.Panel);
    step(this.w, tgt.w, dt);
    step(this.h, tgt.h, dt);
    step(this.p, 0, dt, true);
    const j = jelly(this.w.x, this.h.x, this.p.x);
    const s = shape(j.w, j.h, WIN_W, WIN_H);
    this.open = s.t;
    this.left = s.left;
    this.right = s.right;
    this.hNow = s.h;
    this.path.setAttribute("d", s.path);
    // Panel acildikca yumusak golge (FUN_14002fb07: smoothstep((t-0.35)/0.65), 10 katman 3->39 px).
    const g = Math.min(Math.max((s.t - 0.35) / 0.65, 0), 1);
    const sh = (3 - 2 * g) * g * g;
    this.shade.style.opacity = sh.toFixed(3);
    if (sh > 0.01) {
      this.shade.style.left = `${s.left}px`;
      this.shade.style.width = `${s.right - s.left}px`;
      this.shade.style.height = `${s.h}px`;
      this.shade.style.borderRadius = `0 0 ${s.r}px ${s.r}px`;
    }
    this.clip.style.clipPath = `path('${s.path}')`;

    for (const l of this.layers) {
      l.el.inert = this.approving && !l.el.classList.contains("approval");
      step(l.alpha, l.want(this) ? 1 : 0, dt, true);
      const reveal = Math.min(Math.max((s.h - 0.45 * l.h) / (0.4 * l.h), 0), 1);
      const a = l.alpha.x * reveal;
      l.el.style.opacity = a.toFixed(3);
      l.el.style.visibility = a < 0.01 ? "hidden" : "visible";
      l.el.style.pointerEvents = l.want(this) ? "auto" : "none";
      l.el.style.left = `${CX - l.w / 2}px`;
      l.frame?.(dt, this);
    }
    for (const h of this.hooks) h(dt, this);
    this.sendHit(j.w, j.h);
  }

  private sendHit(w: number, h: number): void {
    // Hedef boyutla animasyon boyutundan buyuk olani: buyurken fare disari "dusmesin".
    const t = targetSize(this.st, this.wide && !this.approving && this.st === St.Panel);
    const hb = hitBox(this.st, Math.max(w, t.w), Math.max(h, t.h));
    this.hit = { x: CX - hb.half, y: 0, w: hb.half * 2, h: hb.h };
    const key = `${Math.round(this.hit.x)},${Math.round(this.hit.w)},${Math.round(this.hit.h)}`;
    if (key !== this.lastHit) {
      this.lastHit = key;
      call("set_hit_rect", { rect: this.hit });
    }
  }

  setKeepOpen(on: boolean): void {
    this.keepOpen = on;
    call("set_force_interactive", { on });
    if (!on && !this.hover) this.settle();
  }

  get approving(): boolean { return app.approvals.length > 0; }
}

export function layer(cls: string, w: number, h: number, want: (n: Notch) => boolean, frame?: Layer["frame"]): Layer {
  const el = document.createElement("div");
  el.className = `layer ${cls}`;
  return { el, w, h, alpha: spring(0, ...PRESET.slide), want, frame };
}

export { dismiss, emit };
