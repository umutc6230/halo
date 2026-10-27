// Kendiliginden PC durumu: dakikada bir okur; disk/bellek/islemci/pil sorunlarinda uyarir,
// secilen aralikla kisa durum raporunu sesli soyler (kullanici basindaysa ve ortam uygunsa).
import { app, dismiss, notify } from "./app";
import { call } from "./ipc";
import { S } from "./strings";
import { say } from "./voice";
import { briefText, cooldown, lowDisks, type PcStatus } from "./pcfmt";

const MIN = 60_000;
let memHigh = 0;
let cpuHigh = 0;
let lastBrief = Date.now();
let lastInput = Date.now();

function alert(key: string, title: string, text: string): void {
  notify({
    key: `pc:${key}`, icon: "bolt", color: "#FFB020", light: "#FFD27A", style: "ripple", title, sub: text,
    actions: [{ label: S.ok, primary: true, run: () => dismiss(`pc:${key}`) }], ttl: 12,
  });
  say(text);
}

async function tick(): Promise<void> {
  const s = await call<PcStatus>("pc_status");
  if (!s) return;
  if (app.settings.pcAlerts) {
    for (const d of lowDisks(s)) {
      if (cooldown(`disk${d.name}`, 6 * 60 * MIN)) alert(`disk${d.name}`, S.diskLowTitle, S.diskLow(d.name, Math.round(d.free_gb)));
    }
    memHigh = s.mem_used_pct >= 90 ? memHigh + 1 : 0;
    if (memHigh >= 2 && cooldown("mem", 30 * MIN)) alert("mem", S.memHighTitle, S.memHigh(s.mem_used_pct));
    cpuHigh = s.cpu_pct >= 90 ? cpuHigh + 1 : 0;
    if (cpuHigh >= 3 && cooldown("cpu", 30 * MIN)) alert("cpu", S.cpuHighTitle, S.cpuHigh(s.cpu_pct));
    if (s.has_battery && !s.charging && s.battery_pct <= 15 && cooldown("bat", 60 * MIN)) {
      alert("bat", S.batLowTitle, S.batLow(s.battery_pct));
    }
  }
  const every = app.settings.pcBrief;
  const quiet = app.voice.phase === "idle" && !app.busy && !app.fullscreen && !app.media.playing && !app.notices.length;
  const present = Date.now() - lastInput < 5 * MIN;
  if (every > 0 && Date.now() - lastBrief >= every * MIN && present && quiet) {
    lastBrief = Date.now();
    say(briefText(s));
  }
}

export function initPcWatch(): void {
  window.addEventListener("halo-input", () => (lastInput = Date.now()));
  window.setTimeout(tick, 20_000);
  window.setInterval(tick, MIN);
}
