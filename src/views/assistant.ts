// Asistan sekmesi: nanobot ile yazisma (OpenRouter). Son konusma + yazma kutusu.
import { app, ask, watch } from "../app";
import { I } from "../icons";
import type { Notch } from "../notch";
import { S } from "../strings";
import { el, pos } from "./dom";
import { renderMd } from "./md";
import type { View } from "./panel";

export function assistantView(n: Notch): View {
  const root = el("div", "v-assist");
  const log = pos(el("div", "as-log"), 44, 32, 334, 62);
  const status = pos(el("div", "as-status"), 44, 32, 334, 62);
  const copy = pos(el("button", "circ as-copy", I.copy), 384, 34, 20, 20);
  const form = pos(el("form", "as-form"), 44, 98, 334, 26);
  const chip = el("span", "as-chip");
  const input = el("input", "as-input") as HTMLInputElement;
  input.maxLength = 2000;
  const send = el("button", "as-send", I.send);
  send.type = "submit";
  form.append(chip, input, send);
  root.append(log, status, copy, form);
  let files: string[] = [];

  const paintChip = () => {
    chip.textContent = files.length ? files.join(", ") : "";
    chip.style.display = files.length ? "" : "none";
  };

  const paint = () => {
    input.placeholder = S.askPlaceholder;
    const ready = app.assistant.ready;
    status.style.display = ready ? "none" : "";
    status.textContent = app.assistant.installed ? S.notReady : S.notInstalled;
    log.replaceChildren();
    // Son kullanici mesaji (soluk) + cevap.
    const tail = app.chat.slice(-2);
    for (const m of tail) {
      const d = el("div", `as-msg ${m.role}${m.error ? " err" : ""}`);
      if (m.role === "assistant" && !m.error) d.append(renderMd(m.text));
      else d.textContent = m.text;
      log.append(d);
    }
    if (app.busy && tail[tail.length - 1]?.role !== "assistant") {
      const d = el("div", "as-msg assistant thinking");
      d.textContent = S.thinking;
      log.append(d);
    }
    log.scrollTop = log.scrollHeight;
    const last = [...app.chat].reverse().find((m) => m.role === "assistant" && !m.error);
    copy.style.display = last && !app.busy ? "" : "none";
    copy.title = S.copy;
    send.disabled = app.busy || !ready;
    form.classList.toggle("busy", app.busy);
  };

  copy.onclick = () => {
    const last = [...app.chat].reverse().find((m) => m.role === "assistant" && !m.error);
    if (last) navigator.clipboard?.writeText(last.text).catch(() => {});
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const t = input.value.trim();
    if (!t || app.busy) return;
    const f = files;
    input.value = "";
    files = [];
    paintChip();
    ask(t, f, f.length ? "halo-files" : "halo-main");
  };
  // Yazarken notch kapanmasin; odaktan cikinca serbest.
  input.onfocus = () => n.setKeepOpen(true);
  input.onblur = () => n.setKeepOpen(false);
  input.onkeydown = (e) => {
    if (e.key === "Escape") input.blur();
  };
  window.addEventListener("halo-assistant-prefill", (e) => {
    const d = (e as CustomEvent<{ text: string; files: string[] }>).detail;
    files = d.files;
    paintChip();
    input.value = d.text;
    setTimeout(() => input.focus(), 60);
  });

  watch("assistant", paint);
  watch("settings", paint);
  paint();
  paintChip();
  return { el: root, title: () => [S.assistant, " ●", app.assistant.ready ? "#33E07A" : "#5c5c5c"], shown: () => setTimeout(() => input.focus(), 80) };
}

