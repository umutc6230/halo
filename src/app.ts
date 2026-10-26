// Uygulama durumu: Rust olaylarindan beslenir, gorunumler buradan okur. Kayitlar diske atomik yazilir.
import { call, on } from "./ipc";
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
  title: string;
  sub: string;
  actions: { label: string; primary?: boolean; run: () => void }[];
  ttl: number; // sn; 0: kullanici kapatana kadar
}

export interface Settings {
  minimal: boolean;
  pet: boolean; // maskot
  lang: Lang;
  tab: number;
}

type Key = "media" | "lyrics" | "battery" | "water" | "pomo" | "todo" | "shelf" | "notice" | "hud" | "settings" | "fullscreen";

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
  hud: null as null | { kind: "volume" | "caps"; until: number },
  waterCfg: { ...WATER_DEFAULT } as WaterCfg,
  waterDay: freshDay(new Date(), WATER_DEFAULT) as WaterDay,
  pomo: pomoNew() as Pomo,
  todo: [] as Task[],
  shelf: [] as ShelfItem[],
  notices: [] as Notice[],
  settings: { minimal: false, pet: true, lang: "tr", tab: 0 } as Settings,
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
  call("resync");
  setInterval(everySecond, 1000);
}

function showHud(kind: "volume" | "caps"): void {
  app.hud = { kind, until: performance.now() + 1400 };
  emit("hud");
}

let batteryBooted = false;
function batteryNotice(prev: Battery, b: Battery): void {
  if (!batteryBooted) return void (batteryBooted = true);
  if (!b.has_battery) return;
  const green = "#1EFC54";
  const red = "#FC4E4E";
  if (b.charging !== prev.charging) {
    if (b.charging) notify({ key: "battery", icon: "bolt", color: green, title: S.charging, sub: S.chargerConnected, actions: [], ttl: 3 });
    else notify({ key: "battery", icon: "bolt", color: "#FEFEFE", title: S.unplugged, sub: `%${b.percent}`, actions: [], ttl: 3 });
  } else if (!b.charging && prev.percent > 20 && b.percent <= 20) {
    notify({ key: "battery", icon: "bolt", color: red, title: S.lowBattery, sub: S.plugSoon, actions: [], ttl: 5 });
  } else if (!b.charging && prev.percent > 10 && b.percent <= 10) {
    notify({ key: "battery", icon: "bolt", color: red, title: S.critical, sub: S.plugNow, actions: [], ttl: 6 });
  } else if (b.charging && prev.percent < 100 && b.percent >= 100) {
    notify({ key: "battery", icon: "bolt", color: green, title: S.full, sub: S.unplug, actions: [], ttl: 4 });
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
    notify({ key: "pomo", icon: "stopwatch", color: "#FC4E4E", title, sub, actions: [{ label: S.ok, primary: true, run: () => dismiss("pomo") }], ttl: 8 });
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
      notify({ key: `task${t.id}`, icon: "checklist", color: "#30C654", title: S.taskTime, sub: t.title, actions: [{ label: S.ok, primary: true, run: () => dismiss(`task${t.id}`) }], ttl: 10 });
    }
  }
  emit("battery"); // saat etiketi her dakika yenilensin diye basliklar dinler
}
