// Uygulama durumu: Rust olaylarindan beslenir, gorunumler buradan okur. Kayitlar diske atomik yazilir.
import { call, invokeRaw, on } from "./ipc";
import {
  WATER_DEFAULT,
  dayKey,
  dueReminder,
  freshDay,
  minuteOfDay,
  pomoNew,
  pomoTick,
  type LyricLine,
  type Mode,
  type Pomo,
  type WaterCfg,
  type WaterDay,
} from "./logic";
import { play } from "./sound";
import { S, setLang, type Lang } from "./strings";

export interface Media {
  active: boolean;
  title: string;
  artist: string;
  album: string;
  playing: boolean;
  position: number;
  duration: number;
  art: string | null;
}

export interface Battery {
  percent: number;
  charging: boolean;
  has_battery: boolean;
}

export interface Task {
  id: number;
  title: string;
  start: string; // "HH:MM" ya da ""
  end: string;
  done: boolean;
  notified?: boolean;
}

export interface ShelfItem {
  name: string;
  size: number;
  dir: boolean;
}

export interface Notice {
  key: string;
  icon: string;
  color: string; // vurgu rengi
  light?: string; // ikon ve birincil buton yazisi (yoksa vurgu rengi)
  /** ripple: su/gorev/pomodoro hatirlatmalari (dalga halkalari); ring: sarj/bt/ag (dolan yay). */
  style?: "ripple" | "ring";
  ring?: number; // ring stilinde dolum 0..1
  title: string;
  sub: string;
  actions: { label: string; primary?: boolean; run: () => void }[];
  ttl: number; // sn; 0: kullanici kapatana kadar
}

export interface Approval { id: number; title: string; detail: string }

export interface Settings {
  minimal: boolean;
  pet: boolean; // maskot
  lang: Lang;
  tab: number;
  voiceReply: boolean; // sesli sorulana sesli cevap (ve hatirlatmalari oku)
  voiceModel: "antalia" | "ema";
  voiceSpeed: number;
  voiceKey: string; // konusma tusu (voice.rs KEYS)
  pcBrief: number; // sesli durum raporu araligi (dk), 0 = kapali
  pcAlerts: boolean; // disk/bellek/islemci/pil uyarilari
}

export type VoicePhase = "idle" | "listening" | "transcribing" | "thinking" | "speaking" | "info";

type Key = "approval" | "media" | "lyrics" | "battery" | "water" | "pomo" | "todo" | "shelf" | "notice" | "hud" | "settings" | "fullscreen" | "assistant" | "voice";

export interface Chat {
  role: "user" | "assistant";
  text: string;
  error?: boolean;
  cron?: boolean; // zamanlanmis gorev ciktisi
}

export interface AssistantStatus {
  installed: boolean;
  has_key: boolean;
  ready: boolean;
  connected: boolean;
  model: string;
}

const subs = new Map<Key, Set<() => void>>();
export function watch(k: Key, cb: () => void): void {
  if (!subs.has(k)) subs.set(k, new Set());
  subs.get(k)!.add(cb);
}
export function emit(k: Key): void {
  subs.get(k)?.forEach((cb) => cb());
}

export const app = {
  media: { active: false, title: "", artist: "", album: "", playing: false, position: 0, duration: 0, art: null } as Media,
  mediaAt: 0, // performance.now() konumun alindigi an
  lyrics: [] as LyricLine[],
  lyricsState: "none" as "none" | "loading" | "ok",
  lyricsKey: "",
  battery: { percent: 100, charging: false, has_battery: false } as Battery,
  volume: { level: 0, muted: false },
  caps: false,
  fullscreen: false,
  hud: null as null | { kind: "volume" | "caps" | "lang"; until: number },
  kbd: "", // klavye dili (tr-TR)
  peak: 0, // cikis sesi tepe seviyesi (canli ses dalgasi)
  chat: [] as Chat[],
  busy: false, // asistan cevap uretiyor
  activeTask: "",
  stopping: false,
  assistant: { installed: false, has_key: false, ready: false, connected: false, model: "" } as AssistantStatus,
  tool: "", // asistanin o an kullandigi arac (cron, web_search...)
  waterCfg: { ...WATER_DEFAULT } as WaterCfg,
  waterDay: freshDay(new Date(), WATER_DEFAULT) as WaterDay,
  pomo: pomoNew() as Pomo,
  todo: [] as Task[],
  shelf: [] as ShelfItem[],
  notices: [] as Notice[],
  approvals: [] as Approval[],
  settings: { minimal: false, pet: true, lang: "tr", tab: 0, voiceReply: true, voiceModel: "antalia", voiceSpeed: 1,
    voiceKey: "ctrl+alt+space", pcBrief: 120, pcAlerts: true } as Settings,
  voice: { phase: "idle" as VoicePhase, level: 0, text: "" },
  cursor: { x: -1000, y: -1000 }, // pencereye gore imlec (maskot bakisi icin)
};

/** Calan medyanin su anki konumu (Rust 500 ms'de bir gonderir; arada tahmin edilir). */
export function mediaPos(): number {
  const m = app.media;
  if (!m.playing) return m.position;
  const p = m.position + (performance.now() - app.mediaAt) / 1000;
  return m.duration > 0 ? Math.min(p, m.duration) : p;
}

// ---------- kayit ----------
const timers = new Map<string, number>();
function persist(name: string, value: unknown): void {
  clearTimeout(timers.get(name));
  timers.set(name, window.setTimeout(() => call("store_save", { name, value }), 300));
}
export const save = {
  settings: () => persist("settings", app.settings),
  todo: () => persist("todo", app.todo),
  water: () => persist("water", { cfg: app.waterCfg, day: app.waterDay }),
  pomo: () => persist("pomodoro", app.pomo),
};

// ---------- bildirimler ----------
export function notify(n: Notice): void {
  app.notices = app.notices.filter((x) => x.key !== n.key);
  app.notices.push(n);
  emit("notice");
}
export function dismiss(key: string): void {
  app.notices = app.notices.filter((x) => x.key !== key);
  emit("notice");
}

export function setTab(i: number): void {
  app.settings.tab = i;
  save.settings();
}

function applyLang(): void {
  setLang(app.settings.lang);
  call("tray_sync", { minimal: app.settings.minimal, pet: app.settings.pet, lang: app.settings.lang });
  emit("settings");
}

// ---------- baslatma ----------
export async function boot(): Promise<void> {
  const st = await call<Partial<Settings>>("store_load", { name: "settings" });
  if (st) app.settings = { ...app.settings, ...st };
  applyLang();

  const todo = await call<Task[]>("store_load", { name: "todo" });
  if (Array.isArray(todo)) app.todo = todo;

  const w = await call<{ cfg: WaterCfg; day: WaterDay }>("store_load", { name: "water" });
  if (w?.cfg) app.waterCfg = { ...WATER_DEFAULT, ...w.cfg };
  if (w?.day && w.day.day === dayKey(new Date())) app.waterDay = w.day;
  else app.waterDay = freshDay(new Date(), app.waterCfg);

  const p = await call<Pomo>("store_load", { name: "pomodoro" });
  if (p?.mode) app.pomo = p;

  app.shelf = (await call<ShelfItem[]>("shelf_list")) ?? [];

  const first = { volume: true, caps: true };
  const ready: Promise<unknown>[] = [];
  ready.push(on<Media>("halo://media", (m) => {
    const art = m.art ?? (m.title === app.media.title && m.artist === app.media.artist ? app.media.art : null);
    app.media = { ...m, art };
    app.mediaAt = performance.now();
    emit("media");
    loadLyrics();
  }));
  ready.push(on<Battery>("halo://battery", (b) => {
    const prev = app.battery;
    app.battery = b;
    batteryNotice(prev, b);
    emit("battery");
  }));
  ready.push(on<{ level: number; muted: boolean }>("halo://volume", (v) => {
    app.volume = v;
    if (first.volume) return void (first.volume = false);
    showHud("volume");
  }));
  ready.push(on<boolean>("halo://caps", (c) => {
    app.caps = c;
    if (first.caps) return void (first.caps = false);
    showHud("caps");
  }));
  ready.push(on<null>("halo://input", () => window.dispatchEvent(new Event("halo-input"))));
  ready.push(on<number>("halo://peak", (p) => (app.peak = p)));
  ready.push(on<string>("halo://kbd", (k) => {
    app.kbd = k;
    showHud("lang");
  }));
  ready.push(on<{ name: string; connected: boolean; battery: number | null }>("halo://bt", (b) => {
    const pct = b.battery ?? null;
    notify({
      key: "bt", icon: "bt", color: "#5EC2FF", style: "ring", ring: b.connected ? (pct ?? 100) / 100 : 0,
      title: b.name, sub: b.connected ? (pct !== null ? `${S.btConnected} · %${pct}` : S.btConnected) : S.btDisconnected,
      actions: [], ttl: 4,
    });
  }));
  ready.push(on<{ state: string; name: string; wifi: boolean }>("halo://net", (n) => {
    const up = n.state === "online";
    notify({
      key: "net", icon: up || n.state === "limited" ? "wifi" : "wifiOff", color: up ? "#5EC2FF" : "#FC4E4E", style: "ring",
      ring: up ? 1 : n.state === "limited" ? 0.4 : 0, title: n.name || S.network,
      sub: up ? S.netConnected : n.state === "limited" ? S.netLimited : S.netOffline, actions: [], ttl: 4,
    });
  }));
  ready.push(on<AsstEvent>("halo://assistant", onAssistant));
  // Onay katmani: riskli arac (mail gonderme vb.) kullanicidan izin ister.
  ready.push(on<Approval>("halo://approval", (a) => {
    if (app.approvals.some((pending) => pending.id === a.id)) return;
    app.approvals.push(a);
    play("task");
    emit("approval");
  }));
  ready.push(on<number>("halo://approval-done", (id) => {
    app.approvals = app.approvals.filter((a) => a.id !== id);
    emit("approval");
  }));
  ready.push(on<{ x: number; y: number }>("halo://cursor", (c) => (app.cursor = c)));
  ready.push(on<boolean>("halo://fullscreen", (f) => {
    app.fullscreen = f;
    emit("fullscreen");
  }));
  ready.push(on<string>("halo://tray", (id) => {
    if (id === "minimal") {
      app.settings.minimal = !app.settings.minimal;
      save.settings();
      applyLang();
    } else if (id === "lang") {
      app.settings.lang = app.settings.lang === "tr" ? "en" : "tr";
      save.settings();
      applyLang();
    } else if (id === "pet") {
      app.settings.pet = !app.settings.pet;
      save.settings();
      applyLang();
    } else if (id === "test-pet") {
      window.dispatchEvent(new Event("halo-test-pet"));
    } else if (id === "test-notice") {
      window.dispatchEvent(new Event("halo-water-due"));
    } else if (id === "about") {
      emit("settings");
      window.dispatchEvent(new Event("halo-about"));
    }
  }));

  await Promise.all(ready);
  // WebView yenilenirse calisan isi yeniden gondermeden ona baglan.
  const work = await call<{id: string; state: string}[]>("task_history");
  const active = work?.find(t => t.state === "running" || t.state === "stopping");
  if (active && !app.activeTask) {
    app.activeTask = active.id;
    app.busy = true;
    app.stopping = active.state === "stopping";
  }
  call("resync");
  pollAssistant();
  setInterval(everySecond, 1000);
}

function showHud(kind: "volume" | "caps" | "lang"): void {
  app.hud = { kind, until: performance.now() + 1400 };
  emit("hud");
}

let batteryBooted = false;
function batteryNotice(prev: Battery, b: Battery): void {
  if (!batteryBooted) return void (batteryBooted = true);
  if (!b.has_battery) return;
  const red = "#FC4E4E";
  if (b.charging !== prev.charging) {
    if (b.charging) notify({ key: "battery", icon: "bolt", color: "#33E07A", style: "ring", ring: b.percent / 100, title: S.charging, sub: S.chargerConnected, actions: [], ttl: 3 });
    else notify({ key: "battery", icon: "bolt", color: "#FEFEFE", style: "ring", ring: b.percent / 100, title: S.unplugged, sub: `%${b.percent}`, actions: [], ttl: 3 });
  } else if (!b.charging && prev.percent > 20 && b.percent <= 20) {
    notify({ key: "battery", icon: "bolt", color: red, style: "ring", ring: b.percent / 100, title: S.lowBattery, sub: S.plugSoon, actions: [], ttl: 5 });
  } else if (!b.charging && prev.percent > 10 && b.percent <= 10) {
    notify({ key: "battery", icon: "bolt", color: red, style: "ring", ring: b.percent / 100, title: S.critical, sub: S.plugNow, actions: [], ttl: 6 });
  } else if (b.charging && prev.percent < 100 && b.percent >= 100) {
    notify({ key: "battery", icon: "bolt", color: "#33E07A", style: "ring", ring: 1, title: S.full, sub: S.unplug, actions: [], ttl: 4 });
  }
}

async function loadLyrics(): Promise<void> {
  const m = app.media;
  const key = m.active ? `${m.artist}|${m.title}` : "";
  if (key === app.lyricsKey) return;
  app.lyricsKey = key;
  app.lyrics = [];
  if (!key) {
    app.lyricsState = "none";
    emit("lyrics");
    return;
  }
  app.lyricsState = "loading";
  emit("lyrics");
  const lines = await call<LyricLine[]>("get_lyrics", { title: m.title, artist: m.artist, album: m.album, duration: m.duration });
  if (app.lyricsKey !== key) return;
  app.lyrics = lines ?? [];
  app.lyricsState = app.lyrics.length ? "ok" : "none";
  emit("lyrics");
}

const POMO_DONE: Record<Mode, () => [string, string]> = {
  focus: () => [S.focusDone, S.focusDoneSub],
  short: () => [S.breakDone, S.breakDoneSub],
  long: () => [S.breakDone, S.breakDoneSub],
};

function everySecond(): void {
  const now = new Date();
  // gun dondu mu
  if (app.waterDay.day !== dayKey(now)) {
    app.waterDay = freshDay(now, app.waterCfg);
    app.todo = app.todo.filter((t) => !t.done);
    save.water();
    save.todo();
    emit("water");
    emit("todo");
  }
  // pomodoro
  const done = pomoTick(app.pomo, Date.now());
  if (done) {
    const [title, sub] = POMO_DONE[done]();
    play(done === "focus" ? "focusDone" : done === "long" ? "longDone" : "breakDone");
    notify({ key: "pomo", icon: "stopwatch", color: "#FC4E4E", style: "ripple", title, sub, actions: [{ label: S.ok, primary: true, run: () => dismiss("pomo") }], ttl: 8 });
    save.pomo();
  }
  if (app.pomo.running || done) emit("pomo");
  // su hatirlatma
  if (dueReminder(app.waterDay, app.waterCfg, minuteOfDay(now))) {
    window.dispatchEvent(new Event("halo-water-due"));
    save.water();
    emit("water");
  }
  // gorev zamani
  const hm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  for (const t of app.todo) {
    if (!t.done && !t.notified && t.start && t.start === hm) {
      t.notified = true;
      save.todo();
      play("task");
      notify({ key: `task${t.id}`, icon: "checklist", style: "ripple", color: "#30C654", title: S.taskTime, sub: t.title, actions: [{ label: S.ok, primary: true, run: () => dismiss(`task${t.id}`) }], ttl: 10 });
    }
  }
  emit("battery"); // saat etiketi her dakika yenilensin diye basliklar dinler
}

// ---------- asistan ----------
type AsstEvent = { kind: "delta" | "tool" | "end" | "error" | "cancelled" | "status"; turn: string; text: string };

let pollTimer = 0;
let historyLoaded = false;
export async function pollAssistant(): Promise<void> {
  window.clearTimeout(pollTimer);
  const st = await call<AssistantStatus>("assistant_status");
  if (st) app.assistant = st;
  // Ilk baglantida son konusmayi geri getir (Halo yeniden acilinca ekran bos kalmasin).
  if (st?.connected && !historyLoaded && !app.chat.length) {
    historyLoaded = true;
    const h = await call<{ role: "user" | "assistant"; text: string }[]>("assistant_history");
    if (h?.length && !app.chat.length) app.chat = h.map((m) => ({ role: m.role, text: m.text }));
  }
  emit("assistant");
  // nanobot acilisi birkac sn surer: baglanana kadar sik, sonra seyrek yokla.
  pollTimer = window.setTimeout(pollAssistant, app.assistant.connected || !app.assistant.has_key ? 30_000 : 1500);
}

/** Ses denetleyicisinin (voice.ts) cevaplara baglanma noktasi. */
export const replyHooks: { delta?: (text: string) => void; cron?: (text: string) => void; cancel?: () => void } = {};

const cronText = new Map<string, string>();
let turnDone: ((text?: string) => void) | null = null;
let turnTimer = 0;

function finishTurn(ok = true): void {
  window.clearTimeout(turnTimer);
  const last = app.chat[app.chat.length - 1];
  app.busy = false;
  app.activeTask = "";
  app.stopping = false;
  app.tool = "";
  app.chat = app.chat.slice(-20);
  turnDone?.(ok && last?.role === "assistant" && !last.error ? last.text : undefined);
  turnDone = null;
}

/** Zamanlanmis gorev (cron) cevabi: bildirim + sohbete ekle. */
function onCron(e: AsstEvent): void {
  if (e.kind === "delta") cronText.set(e.turn, (cronText.get(e.turn) ?? "") + e.text);
  if (e.kind !== "end" && e.kind !== "error") return;
  const text = (cronText.get(e.turn) ?? "").trim();
  cronText.delete(e.turn);
  if (!text) return;
  app.chat.push({ role: "assistant", text, cron: true });
  app.chat = app.chat.slice(-20);
  play("task");
  replyHooks.cron?.(text);
  const key = `cron:${e.turn}`;
  notify({
    key, icon: "spark", color: "#7B4BFF", light: "#B49BFF", style: "ripple", title: S.reminder, sub: text.replace(/\s+/g, " ").slice(0, 90),
    actions: [{ label: S.ok, primary: true, run: () => dismiss(key) }], ttl: 0,
  });
  emit("assistant");
}

function onAssistant(e: AsstEvent): void {
  if (e.kind === "status") return void pollAssistant();
  if (e.turn.startsWith("cron:")) return onCron(e);
  if (!app.activeTask || e.turn !== app.activeTask) return;
  const last = app.chat[app.chat.length - 1];
  if (e.kind === "delta") {
    if (last?.role === "assistant" && !last.error && app.busy) last.text += e.text;
    else app.chat.push({ role: "assistant", text: e.text });
    app.tool = "";
    if (!app.stopping) replyHooks.delta?.(e.text);
  } else if (e.kind === "tool") {
    app.tool = e.text;
  } else {
    if (e.kind === "error") app.chat.push({ role: "assistant", text: S.assistantError(e.text), error: true });
    if (e.kind === "cancelled") app.chat.push({ role: "assistant", text: S.taskCancelledNote, error: true });
    if (e.kind === "error" || e.kind === "cancelled") replyHooks.cancel?.();
    finishTurn(e.kind === "end");
  }
  emit("assistant");
}

/** Modelin bilmedigi yerel saat: "2026-10-26 16:30 Pazartesi (Europe/Istanbul)". */
function nowText(): string {
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, "0");
  const day = d.toLocaleDateString("tr-TR", { weekday: "long" });
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} ${day} (${tz})`;
}

/** Asistana mesaj (istege bagli raf dosyalariyla) gonderir; tur bitince tam cevabi dondurur. */
export async function ask(text: string, files: string[] = []): Promise<string | undefined> {
  if (app.busy || !text.trim()) return;
  app.chat.push({ role: "user", text: files.length ? `${text}  [${files.join(", ")}]` : text });
  app.busy = true;
  const id = crypto.randomUUID();
  app.activeTask = id;
  app.stopping = false;
  app.tool = "";
  emit("assistant");
  const done = new Promise<string | undefined>((res) => (turnDone = res));
  try {
    await invokeRaw("assistant_send", { id, text, files, now: nowText() });
  } catch (e) {
    if (app.activeTask !== id) return done;
    app.chat.push({ role: "assistant", text: String(e), error: true });
    finishTurn(false);
    emit("assistant");
    return;
  }
  if (app.activeTask !== id) return done;
  // Zaman asimi isi bitmis saymaz: gercek iptal ister, motorun teyidini bekler.
  turnTimer = window.setTimeout(() => {
    if (app.activeTask === id) void cancelTask();
  }, 6 * 60_000);
  return done;
}

export async function newChat(): Promise<void> {
  if (app.busy) return;
  try {
    await invokeRaw("assistant_new_chat");
    app.chat = [];
  } catch (e) { app.chat.push({ role: "assistant", text: String(e), error: true }); }
  emit("assistant");
}

let cancelling = false;
export async function cancelTask(): Promise<void> {
  if (!app.activeTask || cancelling) return;
  const id = app.activeTask;
  cancelling = true;
  app.stopping = true;
  replyHooks.cancel?.();
  emit("assistant");
  try { await invokeRaw("assistant_cancel", { id }); }
  catch (e) {
    if (app.activeTask === id) {
      app.chat.push({ role: "assistant", text: String(e), error: true });
      app.stopping = false;
    }
  } finally { cancelling = false; emit("assistant"); }
}
