import "./styles.css";
import { boot } from "./app";
import { call } from "./ipc";
import { Notch } from "./notch";
import { aboutLayer } from "./views/about";
import { approvalLayer } from "./views/approval";
import { bubbleLayer, hudLayer, tickerLayer, voiceLayer } from "./views/compact";
import { Header } from "./views/header";
import { MascotView } from "./views/mascot";
import { lyricsLayer, musicView } from "./views/music";
import { panelLayer } from "./views/panel";
import { pomoView } from "./views/pomo";
import { gotoTab, shelfView } from "./views/shelf";
import { assistantView } from "./views/assistant";
import { todoView } from "./views/todo";
import { waterReminder, waterView } from "./views/water";
import { initPcWatch } from "./pcwatch";
import { initVoice, outLevel, toggleVoice } from "./voice";

async function main(): Promise<void> {
  await boot();
  const root = document.getElementById("stage") as HTMLElement;
  const n = new Notch(root);
  const clip = root.querySelector("#clip") as HTMLElement;

  // Sekme sirasi Nusa ile ayni (Muzik, Pomodoro, Water, Shelf, Todo) + Halo asistani.
  const views = [musicView(n), pomoView(), waterView(), shelfView(n, () => gotoTab(3)), todoView(n), assistantView(n)];
  n.add(tickerLayer());
  n.add(bubbleLayer());
  n.add(voiceLayer(outLevel, toggleVoice));
  n.add(hudLayer());
  n.add(panelLayer(views));
  n.add(lyricsLayer(n));
  n.add(aboutLayer());
  n.add(approvalLayer());
  const header = new Header(clip);
  const mascot = new MascotView(clip, n);
  n.onFrame((dt, x) => {
    mascot.frame(dt);
    header.frame(dt, x);
  });
  window.addEventListener("halo-water-due", waterReminder);
  initVoice();
  initPcWatch();
  if (import.meta.env.DEV) {
    // Test: tiklamalarin hangi ogeye dustugunu terminale yaz.
    document.addEventListener("pointerdown", (e) => {
      const t = e.target as HTMLElement;
      call("debug_log", { msg: `down ${e.clientX},${e.clientY} ${t.tagName}.${t.className}` });
    }, true);
  }
  n.start();
}

main();
