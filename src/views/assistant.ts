// Asistan sekmesi: nanobot (gateway) ile yazisma + ayarlar (OpenRouter anahtari, model, test),
// model secici (OpenRouter listesi, 24 sa cache) ve zamanlanmis gorevler (cron).
import { app, ask, cancelTask, newChat, pollAssistant, watch } from "../app";
import { workLog } from "./work-log";
import { I } from "../icons";
import { call, invokeRaw } from "../ipc";
import type { Notch } from "../notch";
import { S } from "../strings";
import { setVoice, toggleVoice, voiceTest } from "../voice";
import { center, el, pos } from "./dom";
import { renderMd } from "./md";
import type { View } from "./panel";

interface KeyInfo { set: boolean; source: "halo" | "env" | "none"; masked: string; label?: string; usage?: number; limit?: number; error?: string }
interface Model { id: string; name: string; ctx: number; price_in: number; price_out: number; tools: boolean; vision: boolean; structured: boolean; max_out?: number }
interface ModelList { models: Model[]; fetched_at: number; stale: boolean; warning?: string }
interface TestResult { ok: boolean; ms: number; cost?: number; reply: string; error?: string }
interface Task { id: string; name: string; enabled: boolean; kind: string; at_ms?: number; every_ms?: number; expr?: string; message: string; next_ms?: number; last_status?: string }

type Page = "chat" | "settings" | "models" | "tasks" | "voice" | "mail" | "setup" | "work";
interface MailStatus { addr: string; imap: string; smtp: string; has_pass: boolean }
interface TtsStatus { installed: boolean; running: boolean; ready: string[] }

export const fmtCtx = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : `${n}`);
export const fmtPrice = (m: Pick<Model, "price_in" | "price_out">) =>
  m.price_in === 0 && m.price_out === 0 ? S.free : `$${+m.price_in.toFixed(3)}/$${+m.price_out.toFixed(3)}`;

function fmtWhen(ms?: number): string {
  if (!ms) return "-";
  const d = new Date(ms);
  return d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function fmtSchedule(t: Task): string {
  if (t.kind === "every" && t.every_ms) {
    const m = Math.round(t.every_ms / 60000);
    return m >= 60 && m % 60 === 0 ? S.everyH(m / 60) : S.everyM(Math.max(m, 1));
  }
  if (t.kind === "cron" && t.expr) return t.expr;
  return S.once;
}

export function assistantView(n: Notch): View {
  const root = el("div", "v-assist");
  let page: Page = "chat";
  const keepOpen = (inp: HTMLElement) => {
    inp.addEventListener("focus", () => n.setKeepOpen(true));
    inp.addEventListener("blur", () => n.setKeepOpen(false));
  };

  // ---------------- sohbet ----------------
  const chat = el("div", "as-page");
  const log = pos(el("div", "as-log"), 44, 32, 334, 62);
  const status = pos(el("div", "as-status"), 44, 32, 334, 62);
  const copy = pos(el("button", "circ as-copy", I.copy), 384, 34, 20, 20);
  const gear = center(el("button", "circ sm", I.sliders), 394, 19, 20, 20);
  const workB = pos(el("button", "pill sm"), 302, 9.5, 76, 20);
  workB.onclick = () => go("work");
  const journal = workLog(() => go("chat"));
  const form = pos(el("form", "as-form"), 44, 98, 334, 26);
  const chip = el("span", "as-chip");
  const input = el("input", "as-input") as HTMLInputElement;
  input.maxLength = 4000;
  const send = el("button", "as-send", I.send) as HTMLButtonElement;
  send.type = "submit";
  const mic = el("button", "as-mic", I.mic) as HTMLButtonElement;
  mic.type = "button";
  mic.onclick = () => toggleVoice();
  form.append(chip, input, mic, send);
  chat.append(log, status, copy, gear, workB, form);
  let files: string[] = [];

  // ---------------- ayarlar ----------------
  const set = el("div", "as-page");
  const back = center(el("button", "circ", I.left), 30, 19.2, 22, 22);
  const setTitle = pos(el("div", "w-set-title"), 45.6, 9.5);
  const label = (y: number) => pos(el("div", "w-label"), 21.6, y - 8);
  const lKey = label(48), lModel = label(80), lTasks = label(112);
  const keyVal = pos(el("div", "as-val"), 86, 40, 170, 16);
  const keySub = pos(el("div", "as-sub"), 86, 55, 200, 12);
  const keyInput = pos(el("input", "as-key"), 86, 38, 200, 22) as HTMLInputElement;
  keyInput.type = "password";
  keyInput.placeholder = "sk-or-v1-…";
  keyInput.autocomplete = "off";
  const keyEdit = pos(el("button", "pill sm"), 292, 38, 54, 20);
  const keyDel = pos(el("button", "pill sm red"), 350, 38, 48, 20);
  const modelBtn = pos(el("button", "as-model"), 86, 70, 212, 20);
  const modelSub = pos(el("div", "as-sub"), 86, 89, 212, 12);
  const testB = pos(el("button", "pill sm"), 304, 70, 94, 20);
  const testSub = pos(el("div", "as-sub r"), 254, 89, 144, 12);
  const tasksB = pos(el("button", "pill sm"), 86, 102, 78, 20);
  const voiceB = pos(el("button", "pill sm"), 168, 102, 58, 20);
  const mailB = pos(el("button", "pill sm"), 230, 102, 72, 20);
  const newB = pos(el("button", "pill sm"), 306, 102, 92, 20) as HTMLButtonElement;
  const setupB = pos(el("button", "pill sm"), 310, 9.5, 88, 20);
  set.append(setupB);
  set.append(back, setTitle, lKey, lModel, lTasks, keyVal, keySub, keyInput, keyEdit, keyDel, modelBtn, modelSub, testB, testSub, tasksB, voiceB, mailB, newB);

  // ---------------- model secici ----------------
  const pick = el("div", "as-page");
  const back2 = center(el("button", "circ", I.left), 30, 19.2, 22, 22);
  // Ust satirin ortasi ortak baslikta (sarj/tarih/saat): kontroller ikinci satirda.
  const refresh = pos(el("button", "pill sm"), 300, 9.5, 98, 20);
  const search = pos(el("input", "as-search"), 21.6, 33, 300, 21) as HTMLInputElement;
  const toolsOnly = pos(el("button", "pill sm sel"), 326, 33.5, 72, 20);
  const list = pos(el("div", "as-list"), 21.6, 58, 376.8, 68);
  const listNote = pos(el("div", "as-sub"), 21.6, 58, 376.8, 68);
  pick.append(back2, search, toolsOnly, refresh, list, listNote);

  // ---------------- gorevler ----------------
  const tasks = el("div", "as-page");
  const back3 = center(el("button", "circ", I.left), 30, 19.2, 22, 22);
  const taskTitle = pos(el("div", "w-set-title"), 45.6, 9.5);
  const taskRefresh = pos(el("button", "pill sm"), 330, 9.5, 68, 20);
  const tlist = pos(el("div", "as-list"), 21.6, 34, 376.8, 92);
  const tnote = pos(el("div", "as-sub c"), 21.6, 60, 376.8, 40);
  tasks.append(back3, taskTitle, taskRefresh, tlist, tnote);

  // ---------------- ses ----------------
  const vpage = el("div", "as-page");
  const back4 = center(el("button", "circ", I.left), 30, 19.2, 22, 22);
  const vTitle = pos(el("div", "w-set-title"), 45.6, 9.5);
  const vl1 = label(48), vl2 = label(80), vl3 = label(112);
  const replyB = pos(el("button", "pill sm"), 104, 38, 56, 20);
  const keyB = pos(el("button", "pill sm"), 164, 38, 130, 20);
  const hint = pos(el("div", "as-sub"), 300, 43, 98, 12);
  const mA = pos(el("button", "pill sm"), 104, 70, 64, 20);
  const mE = pos(el("button", "pill sm"), 172, 70, 54, 20);
  const spM = center(el("button", "circ sm"), 248, 80, 20, 20);
  const spV = center(el("div", "w-val"), 282, 80, 44, 18);
  const spP = center(el("button", "circ sm"), 316, 80, 20, 20);
  spM.textContent = "−";
  spP.textContent = "+";
  const listenB = pos(el("button", "pill sm"), 338, 70, 60, 20);
  const briefB = pos(el("button", "pill sm"), 104, 102, 112, 20);
  const alertsB = pos(el("button", "pill sm"), 220, 102, 96, 20);
  const ttsSt = pos(el("div", "as-sub"), 322, 106, 76, 12);
  vpage.append(back4, vTitle, vl1, vl2, vl3, replyB, keyB, hint, mA, mE, spM, spV, spP, listenB, briefB, alertsB, ttsSt);
  const KEY_ORDER = ["ctrl+alt+space", "ctrl+space", "f8", "f9", "f10", "insert"];
  const BRIEFS = [0, 60, 120, 240];
  keyB.onclick = () => {
    const i = KEY_ORDER.indexOf(app.settings.voiceKey);
    setVoice({ voiceKey: KEY_ORDER[(i + 1) % KEY_ORDER.length] });
  };
  briefB.onclick = () => setVoice({ pcBrief: BRIEFS[(BRIEFS.indexOf(app.settings.pcBrief) + 1) % BRIEFS.length] });
  alertsB.onclick = () => setVoice({ pcAlerts: !app.settings.pcAlerts });
  let tts: TtsStatus | null = null;
  let ttsTimer = 0;
  async function loadTts() {
    window.clearTimeout(ttsTimer);
    tts = (await call<TtsStatus>("tts_status")) ?? null;
    paint();
    // Isinirken durumu izle.
    if (page === "voice" && tts?.running && !tts.ready.includes(app.settings.voiceModel)) ttsTimer = window.setTimeout(loadTts, 1500);
  }
  back4.onclick = () => go("settings");
  voiceB.onclick = () => go("voice");
  replyB.onclick = () => setVoice({ voiceReply: !app.settings.voiceReply });
  mA.onclick = () => setVoice({ voiceModel: "antalia" });
  mE.onclick = () => setVoice({ voiceModel: "ema" });
  const speed = (d: number) => setVoice({ voiceSpeed: Math.round(Math.min(1.5, Math.max(0.7, app.settings.voiceSpeed + d)) * 10) / 10 });
  spM.onclick = () => speed(-0.1);
  spP.onclick = () => speed(0.1);
  listenB.onclick = () => {
    voiceTest();
    window.setTimeout(loadTts, 800);
  };

  // ---------------- e-posta ----------------
  const mpage = el("div", "as-page");
  const back5 = center(el("button", "circ", I.left), 30, 19.2, 22, 22);
  const mTitle = pos(el("div", "w-set-title"), 45.6, 9.5);
  const ml1 = label(48), ml2 = label(80);
  const addrIn = pos(el("input", "as-key"), 86, 38, 152, 22) as HTMLInputElement;
  const passIn = pos(el("input", "as-key"), 244, 38, 154, 22) as HTMLInputElement;
  const imapIn = pos(el("input", "as-key"), 86, 70, 152, 22) as HTMLInputElement;
  const smtpIn = pos(el("input", "as-key"), 244, 70, 154, 22) as HTMLInputElement;
  passIn.type = "password";
  [addrIn, passIn, imapIn, smtpIn].forEach((i) => ((i.autocomplete = "off"), (i.spellcheck = false), keepOpen(i)));
  addrIn.placeholder = "ad@gmail.com";
  imapIn.placeholder = "imap.gmail.com:993";
  smtpIn.placeholder = "smtp.gmail.com:587";
  const mSave = pos(el("button", "pill sm"), 86, 102, 104, 20);
  const mDel = pos(el("button", "pill sm red"), 194, 102, 44, 20);
  const mNote = pos(el("div", "as-sub wrap"), 244, 99, 154, 26);
  mpage.append(back5, mTitle, ml1, ml2, addrIn, passIn, imapIn, smtpIn, mSave, mDel, mNote);
  let mail: MailStatus | null = null;
  let mailNote = "";
  let mailBusy = false;
  async function loadMail() {
    mail = (await call<MailStatus>("mail_get")) ?? null;
    addrIn.value = mail?.addr ?? "";
    imapIn.value = mail?.imap ?? "";
    smtpIn.value = mail?.smtp ?? "";
    passIn.value = "";
    paint();
  }
  addrIn.onchange = async () => {
    const g = await call<[string, string] | null>("mail_guess", { addr: addrIn.value });
    if (g && !imapIn.value) imapIn.value = g[0];
    if (g && !smtpIn.value) smtpIn.value = g[1];
    mailNote = /@(outlook|hotmail|live|msn)\./i.test(addrIn.value) ? S.mailMsWarn : "";
    paint();
  };
  mSave.onclick = async () => {
    if (mailBusy) return;
    mailBusy = true;
    mailNote = S.mailChecking;
    paint();
    try {
      await invokeRaw("mail_set", { addr: addrIn.value, pass: passIn.value, imap: imapIn.value, smtp: smtpIn.value });
      mailNote = S.mailSaved;
      await loadMail();
      pollAssistant();
    } catch (e) {
      mailNote = String(e);
    }
    mailBusy = false;
    paint();
  };
  mDel.onclick = async () => {
    try {
      await invokeRaw("mail_clear");
      mailNote = S.mailRemoved;
      await loadMail();
    } catch (e) {
      mailNote = String(e);
      paint();
    }
  };
  back5.onclick = () => go("settings");
  mailB.onclick = () => go("mail");

  const setup = el("div", "as-page");
  const setupBack = center(el("button", "circ", I.left), 30, 19.2, 22, 22);
  const setupTitle = pos(el("div", "w-set-title"), 45.6, 9.5);
  const setupRefresh = pos(el("button", "pill sm"), 310, 9.5, 88, 20);
  const setupText = pos(el("div", "runtime-report"), 22, 34, 376, 92);
  setup.append(setupBack, setupTitle, setupRefresh, setupText);
  setupBack.onclick = () => go("settings");
  setupB.onclick = () => go("setup");
  setupRefresh.onclick = () => void loadRuntime();
  async function loadRuntime() {
    setupText.textContent = S.loading;
    try {
      const report = await invokeRaw<{ components: { name: string; found: boolean; path: string | null }[]; error: string | null }>("runtime_status");
      setupText.textContent = report.components.map((c) => `${c.name}: ${c.found ? S.componentFound : S.componentMissing}${c.path ? `\n${c.path}` : ""}`).join("\n\n") + `\n\n${report.error ?? S.setupHint}`;
    } catch (e) { setupText.textContent = String(e); }
  }
  root.append(chat, set, pick, tasks, vpage, mpage, setup, journal.el);

  let key: KeyInfo | null = null;
  let editingKey = false;
  let models: ModelList | null = null;
  let onlyTools = true;
  let test: TestResult | null = null;
  let testing = false;
  let taskList: Task[] = [];
  let note = ""; // ayar sayfasindaki son hata/bilgi

  const go = (p: Page) => {
    page = p;
    if (p === "settings") loadKey(true);
    if (p === "models") loadModels(false);
    if (p === "tasks") loadTasks();
    if (p === "work") void journal.load();
    if (p === "voice") loadTts();
    if (p === "setup") void loadRuntime();
    if (p === "mail") ((mailNote = ""), loadMail());
    paint();
    window.dispatchEvent(new Event("halo-title"));
  };

  async function loadKey(check: boolean) {
    key = (await call<KeyInfo>("or_key_status", { check })) ?? null;
    paint();
  }
  async function loadModels(force: boolean) {
    listNote.textContent = S.loading;
    try {
      models = await invokeRaw<ModelList>("or_models", { refresh: force });
    } catch (e) {
      listNote.textContent = String(e);
    }
    paint();
  }
  async function loadTasks() {
    tnote.textContent = S.loading;
    try {
      taskList = await invokeRaw<Task[]>("assistant_tasks");
      tnote.textContent = "";
    } catch (e) {
      taskList = [];
      tnote.textContent = String(e);
    }
    paint();
  }
  const current = () => models?.models.find((m) => m.id === app.assistant.model);

  // ---------------- olaylar ----------------
  gear.onclick = () => go("settings");
  back.onclick = () => go("chat");
  back2.onclick = back3.onclick = () => go("settings");
  modelBtn.onclick = () => go("models");
  tasksB.onclick = () => go("tasks");
  newB.onclick = async () => {
    await newChat();
    go("chat");
  };
  keyEdit.onclick = async () => {
    if (!editingKey) {
      editingKey = true;
      keyInput.value = "";
      paint();
      setTimeout(() => keyInput.focus(), 30);
      return;
    }
    const v = keyInput.value.trim();
    if (!v) return void ((editingKey = false), paint());
    keyEdit.textContent = "…";
    try {
      key = await invokeRaw<KeyInfo>("or_key_set", { key: v });
      editingKey = false;
      note = S.keySaved;
      keyInput.value = "";
      pollAssistant();
    } catch (e) {
      note = String(e);
    }
    paint();
  };
  keyInput.onkeydown = (e) => {
    if (e.key === "Enter") keyEdit.click();
    if (e.key === "Escape") ((editingKey = false), keyInput.blur(), paint());
  };
  keyDel.onclick = async () => {
    if (key?.source !== "halo") return;
    try {
      key = await invokeRaw<KeyInfo>("or_key_clear");
      note = S.keyRemoved;
      pollAssistant();
    } catch (e) {
      note = String(e);
    }
    paint();
  };
  testB.onclick = async () => {
    if (testing || !app.assistant.model) return;
    testing = true;
    test = null;
    paint();
    try {
      test = await invokeRaw<TestResult>("or_test", { model: app.assistant.model });
    } catch (e) {
      test = { ok: false, ms: 0, reply: "", error: String(e) };
    }
    testing = false;
    paint();
  };
  search.oninput = () => paintList();
  search.onkeydown = (e) => e.key === "Escape" && search.blur();
  toolsOnly.onclick = () => ((onlyTools = !onlyTools), paint());
  refresh.onclick = () => loadModels(true);
  taskRefresh.onclick = () => loadTasks();
  [input, keyInput, search].forEach(keepOpen);

  async function choose(m: Model) {
    try {
      const id = await invokeRaw<string>("assistant_set_model", { model: m.id, ctx: m.ctx, maxOut: m.max_out ?? null });
      app.assistant.model = id;
      test = null;
      note = m.tools ? "" : S.noToolsWarn;
    } catch (e) {
      note = String(e);
    }
    go("settings");
  }

  async function taskAction(t: Task, action: "delete" | "enable" | "disable" | "run") {
    try {
      taskList = await invokeRaw<Task[]>("assistant_task", { id: t.id, action });
      tnote.textContent = action === "run" ? S.taskRunning : "";
    } catch (e) {
      tnote.textContent = String(e);
    }
    paint();
  }

  // ---------------- cizim ----------------
  const toolName = (t: string) => S.toolNames[t.split(",")[0].trim()] ?? t;

  function paintChat() {
    input.placeholder = S.askPlaceholder;
    const a = app.assistant;
    const ready = a.connected;
    status.style.display = ready ? "none" : "";
    status.textContent = !a.installed ? S.notInstalled : !a.has_key ? S.needKey : S.notReady;
    log.replaceChildren();
    const tail = app.chat.slice(-2);
    for (const m of tail) {
      const d = el("div", `as-msg ${m.role}${m.error ? " err" : ""}${m.cron ? " cron" : ""}`);
      if (m.role === "assistant" && !m.error) d.append(renderMd(m.text));
      else d.textContent = m.text;
      log.append(d);
    }
    if (app.stopping || (app.busy && tail[tail.length - 1]?.role !== "assistant")) {
      const d = el("div", "as-msg assistant thinking");
      d.textContent = app.stopping ? S.stoppingWork : app.tool ? `${toolName(app.tool)}…` : S.thinking;
      log.append(d);
    }
    log.scrollTop = log.scrollHeight;
    log.classList.toggle("scrolled", log.scrollTop > 0);
    const last = [...app.chat].reverse().find((m) => m.role === "assistant" && !m.error);
    copy.style.display = last && !app.busy ? "" : "none";
    copy.title = S.copy;
    gear.title = S.asSettings;
    send.disabled = !app.busy && !ready;
    send.innerHTML = app.busy ? "■" : I.send;
    send.title = app.busy ? (app.stopping ? S.stoppingWork : S.stopWork) : S.assistant;
    send.setAttribute("aria-label", app.busy ? S.stopWork : S.assistant);
    input.disabled = app.busy;
    workB.textContent = S.workLog;
    mic.title = S.micTitle;
    mic.classList.toggle("on", app.voice.phase === "listening");
    form.classList.toggle("busy", app.busy);
    chip.textContent = files.join(", ");
    chip.style.display = files.length ? "" : "none";
  }

  function paintSettings() {
    newB.disabled = app.busy;
    setTitle.textContent = S.asSettings;
    lKey.textContent = S.apiKey;
    lModel.textContent = S.model;
    lTasks.textContent = S.more;
    keyInput.style.display = editingKey ? "" : "none";
    keyVal.style.display = editingKey ? "none" : "";
    keyVal.textContent = key?.set ? key.masked : S.noKey;
    keyVal.classList.toggle("warn", !key?.set);
    const src = key?.source === "env" ? S.fromEnv : key?.source === "halo" ? S.inHalo : "";
    const bal = key?.usage != null ? ` · ${S.spent} $${key.usage.toFixed(2)}${key.limit != null ? ` / $${key.limit}` : ""}` : "";
    keySub.textContent = editingKey ? "" : note || key?.error || `${src}${bal}`;
    keySub.classList.toggle("err", !!key?.error || /gecersiz|yetersiz|hata|ulasilamadi/i.test(note));
    keyEdit.textContent = editingKey ? S.save : key?.set ? S.change : S.add;
    keyDel.textContent = S.remove;
    keyDel.style.display = !editingKey && key?.source === "halo" ? "" : "none";
    const m = current();
    modelBtn.replaceChildren();
    const mn = el("span");
    mn.textContent = m?.name ?? (app.assistant.model || "-");
    modelBtn.append(mn, el("i", "", I.right));
    modelSub.textContent = m
      ? `${fmtCtx(m.ctx)} · ${fmtPrice(m)} /1M · ${m.tools ? S.toolsOk : S.toolsNo} · ${m.vision ? S.visionOk : S.visionNo}`
      : app.assistant.model;
    modelSub.classList.toggle("err", !!m && !m.tools);
    testB.textContent = testing ? S.testing : S.test;
    testSub.classList.toggle("err", !!test && !test.ok);
    testSub.textContent = !test
      ? ""
      : test.ok
        ? `✓ ${(test.ms / 1000).toFixed(1)} sn${test.cost != null ? ` · $${test.cost.toFixed(5)}` : ""}`
        : (test.error ?? S.failed);
    testSub.title = test?.reply ?? "";
    tasksB.innerHTML = `<i>${I.clock}</i><span>${S.tasks}</span>`;
    newB.textContent = S.newChat;
    voiceB.innerHTML = `<i>${I.mic}</i><span>${S.voice}</span>`;
    mailB.textContent = S.mail;
  }

  function paintList() {
    search.placeholder = S.searchModel;
    toolsOnly.textContent = S.toolsOnly;
    toolsOnly.classList.toggle("sel", onlyTools);
    const age = models ? Math.round((Date.now() / 1000 - models.fetched_at) / 3600) : 0;
    refresh.innerHTML = `<span>${S.refresh}${models ? ` · ${age < 1 ? S.now : `${age} ${S.hours1}`}` : ""}</span>`;
    refresh.title = models?.warning ?? "";
    refresh.classList.toggle("red", !!models?.stale);
    if (!models) return void (list.replaceChildren(), (listNote.style.display = ""));
    const q = search.value.trim().toLowerCase();
    const rows = models.models
      .filter((m) => (!onlyTools || m.tools) && (!q || m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)))
      .slice(0, 80);
    listNote.style.display = rows.length ? "none" : "";
    listNote.textContent = models.warning ?? (rows.length ? "" : S.noMatch);
    list.replaceChildren(
      ...rows.map((m) => {
        const r = el("button", `as-row${m.id === app.assistant.model ? " on" : ""}`);
        const nm = el("span", "n");
        nm.textContent = m.name;
        nm.title = m.id;
        const meta = el("span", "m");
        meta.textContent = `${fmtCtx(m.ctx)} · ${fmtPrice(m)}${m.vision ? " · 👁" : ""}${m.tools ? "" : " · ⚠"}`;
        r.append(nm, meta);
        r.onclick = () => choose(m);
        return r;
      }),
    );
  }

  function paintTasks() {
    taskTitle.textContent = S.tasks;
    taskRefresh.textContent = S.refresh;
    if (!taskList.length && !tnote.textContent) tnote.textContent = S.noTasksHint;
    tnote.style.display = taskList.length ? "none" : "";
    tlist.replaceChildren(
      ...taskList.map((t) => {
        const r = el("div", `as-row task${t.enabled ? "" : " off"}`);
        const nm = el("span", "n");
        nm.textContent = t.name || t.message;
        nm.title = t.message;
        const meta = el("span", "m");
        meta.textContent = `${fmtSchedule(t)} · ${S.nextRun} ${fmtWhen(t.next_ms)}`;
        const btn = (icon: string, title: string, fn: () => void) => {
          const b = el("button", "circ xs", icon);
          b.title = title;
          b.onclick = (e) => (e.stopPropagation(), fn());
          return b;
        };
        r.append(
          nm,
          meta,
          btn(I.play, S.runNow, () => taskAction(t, "run")),
          btn(t.enabled ? I.pause : I.bell, t.enabled ? S.pause : S.resume, () => taskAction(t, t.enabled ? "disable" : "enable")),
          btn(I.trash, S.remove, () => taskAction(t, "delete")),
        );
        return r;
      }),
    );
  }

  function paintMail() {
    mTitle.textContent = S.mail;
    ml1.textContent = S.mailAddr;
    ml2.textContent = S.mailServers;
    passIn.placeholder = mail?.has_pass ? S.mailPassKeep : S.mailPassPh;
    mSave.textContent = mailBusy ? "…" : S.mailSave;
    mDel.textContent = S.remove;
    mDel.style.display = mail?.addr ? "" : "none";
    mNote.textContent = mailNote || S.mailHint;
    mNote.classList.toggle("err", !!mailNote && mailNote !== S.mailSaved && mailNote !== S.mailChecking && mailNote !== S.mailRemoved);
  }

  function paintVoice() {
    const st = app.settings;
    vTitle.textContent = S.voice;
    vl1.textContent = S.voiceReplyLabel;
    vl2.textContent = S.voice;
    vl3.textContent = S.pcLabel;
    replyB.textContent = st.voiceReply ? S.on : S.off;
    replyB.classList.toggle("sel", st.voiceReply);
    keyB.textContent = `${S.keyLabel}: ${S.keyNames[st.voiceKey] ?? st.voiceKey}`;
    keyB.title = S.keyHint;
    hint.textContent = S.keyHint;
    hint.title = S.keyHint;
    briefB.textContent = S.briefLabel(st.pcBrief);
    briefB.classList.toggle("sel", st.pcBrief > 0);
    alertsB.textContent = S.alertsLabel(st.pcAlerts);
    alertsB.classList.toggle("sel", st.pcAlerts);
    mA.textContent = "Antalia";
    mE.textContent = "EMA";
    mA.classList.toggle("sel", st.voiceModel === "antalia");
    mE.classList.toggle("sel", st.voiceModel === "ema");
    spV.textContent = `${st.voiceSpeed.toFixed(1)}x`;
    listenB.textContent = S.listenTest;
    ttsSt.textContent = !tts ? "…" : !tts.installed ? S.ttsMissing : !tts.running ? S.ttsIdle : tts.ready.includes(st.voiceModel) ? S.ttsReady : S.ttsWarming;
    ttsSt.classList.toggle("warn", !!tts && !tts.installed);
    ttsSt.title = `${S.ttsLabel}: ${ttsSt.textContent} · ${S.sttInfo}`;
  }

  function paint() {
    journal.el.style.display = page === "work" ? "" : "none";
    setupB.textContent = setupTitle.textContent = S.setup;
    setupRefresh.textContent = S.refresh;
    setup.style.display = page === "setup" ? "" : "none";
    chat.style.display = page === "chat" ? "" : "none";
    set.style.display = page === "settings" ? "" : "none";
    pick.style.display = page === "models" ? "" : "none";
    tasks.style.display = page === "tasks" ? "" : "none";
    vpage.style.display = page === "voice" ? "" : "none";
    mpage.style.display = page === "mail" ? "" : "none";
    if (page === "chat") paintChat();
    if (page === "settings") paintSettings();
    if (page === "models") paintList();
    if (page === "tasks") paintTasks();
    if (page === "voice") paintVoice();
    if (page === "mail") paintMail();
  }

  log.onscroll = () => log.classList.toggle("scrolled", log.scrollTop > 0);
  copy.onclick = () => {
    const last = [...app.chat].reverse().find((m) => m.role === "assistant" && !m.error);
    if (last) navigator.clipboard?.writeText(last.text).catch(() => {});
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    if (app.busy) { void cancelTask(); return; }
    const t = input.value.trim();
    if (!t || app.busy) return;
    const f = files;
    input.value = "";
    files = [];
    ask(t, f);
  };
  input.onkeydown = (e) => {
    if (e.key === "Escape") input.blur();
  };
  window.addEventListener("halo-assistant-prefill", (e) => {
    const d = (e as CustomEvent<{ text: string; files: string[] }>).detail;
    files = d.files;
    page = "chat";
    paint();
    input.value = d.text;
    setTimeout(() => input.focus(), 60);
  });

  watch("assistant", paint);
  watch("voice", () => page === "chat" && paint());
  watch("settings", paint);
  // Model adi ve fiyati icin liste (cache'ten, ag yoksa sessiz).
  invokeRaw<ModelList>("or_models", { refresh: false }).then((l) => ((models = l), paint())).catch(() => {});
  paint();
  return {
    el: root,
    nav: () => page === "chat",
    title: () => (page === "chat" ? [S.assistant, " ●", app.assistant.connected ? "#33E07A" : "#5c5c5c"] : [""]),
    shown: () => ((page = "chat"), paint(), setTimeout(() => input.focus(), 80)),
  };
}
