import { invokeRaw, on } from "../ipc";
import { S } from "../strings";
import { I } from "../icons";
import { center, el, pos } from "./dom";

export interface WorkItem {
  id: string; prompt: string; files: string[]; state: string;
  created_at: number; updated_at: number; response: string; tools: string[]; note: string;
}

export function workLabel(state: string): string {
  return ({running: S.workRunning, stopping: S.taskStopping, answered: S.taskAnswered,
    failed: S.taskFailed, cancelled: S.taskCancelled, interrupted: S.taskInterrupted} as Record<string, string>)[state] ?? state;
}

export function workLog(back: () => void) {
  const root = el("div", "as-page");
  const backB = center(el("button", "circ", I.left), 30, 19.2, 22, 22);
  backB.setAttribute("aria-label", "Back");
  backB.onclick = back;
  const title = pos(el("div", "w-set-title"), 45.6, 9.5);
  const refresh = pos(el("button", "pill sm"), 330, 9.5, 68, 20);
  const list = pos(el("div", "as-list work-log"), 21.6, 34, 376.8, 92);
  list.setAttribute("aria-label", "Work log");
  root.append(backB, title, refresh, list);
  let request = 0;
  async function load() {
    const seq = ++request;
    title.textContent = S.workLog;
    refresh.textContent = S.refresh;
    try {
      const items = await invokeRaw<WorkItem[]>("task_history");
      if (seq !== request) return;
      const open = new Set([...list.querySelectorAll<HTMLDetailsElement>("details[open]")].map(d => d.dataset.id));
      const top = list.scrollTop;
      list.replaceChildren();
      const hint = el("p", "work-note");
      hint.textContent = S.workLogHint;
      list.append(hint);
      if (!items.length) {
        const empty = el("p"); empty.textContent = S.noWork; list.append(empty);
      }
      for (const item of items) {
        const row = el("details", "work-row");
        row.dataset.id = item.id;
        row.open = open.has(item.id);
        const summary = el("summary");
        summary.textContent = `${workLabel(item.state)} · ${item.prompt}`;
        const meta = el("div", "work-note");
        meta.textContent = new Date(item.created_at).toLocaleString();
        const body = el("div", "work-body");
        body.textContent = [item.prompt, ...item.files, item.response, item.tools.join(" → "), item.note].filter(Boolean).join("\n\n");
        row.append(summary, meta, body);
        list.append(row);
      }
      list.scrollTop = top;
    } catch (e) { if (seq === request) list.textContent = String(e); }
  }
  refresh.onclick = () => void load();
  void on("halo://tasks", () => { if (root.style.display !== "none") void load(); });
  return { el: root, load };
}
