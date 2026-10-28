// Sesli asistan denetleyicisi: dinle (Rust/WASAPI) -> yaziya cevir (OpenRouter) -> asistana sor ->
// cevabi cumle cumle TTS Studyo ile seslendir (Web Audio). Ctrl+Alt+Bosluk ya da mikrofon dugmesi.
import { app, ask, dismiss, emit, notify, replyHooks, save, type VoicePhase } from "./app";
import { call, invokeRaw, on } from "./ipc";
import { speakable, takeSentences } from "./speech";
import { lang, S } from "./strings";

const RATE = 48_000;
const MAX_SPOKEN = 900; // daha uzun cevaplarin devami ekranda kalir

let ctx: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let nextTime = 0;
let sources: AudioBufferSourceNode[] = [];
let sayId = 0; // her seslendirme parcasinin kimligi; durdurunca eskiler yok sayilir
let liveIds = new Set<number>();

let speaking = false; // bu cevap seslendirilecek mi
let buf = ""; // henuz cumleye donusmemis cevap metni
let spokenChars = 0;
let queue: string[] = [];
let pumping = false;
let replyDone = true;
let infoTimer = 0;

function setPhase(p: VoicePhase, text?: string): void {
  app.voice.phase = p;
  if (text !== undefined) app.voice.text = text;
  if (p !== "listening") app.voice.level = 0;
  emit("voice");
}

/** Kisa bilgi/hata metni gosterir, sonra kapanir. */
function info(text: string, ms = 2600): void {
  window.clearTimeout(infoTimer);
  setPhase("info", text);
  infoTimer = window.setTimeout(() => app.voice.phase === "info" && setPhase("idle", ""), ms);
}

function audio(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext({ sampleRate: RATE });
    analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.connect(ctx.destination);
  }
  return ctx;
}

/** Cikis seviyesi 0..1 (konusurken notch dalgasi icin). */
export function outLevel(): number {
  if (!analyser || !speaking) return 0;
  const d = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(d);
  let s = 0;
  for (const x of d) s += x * x;
  return Math.min(Math.sqrt(s / d.length) * 6, 1);
}

function playChunk(b64: string): void {
  const c = audio();
  const bin = atob(b64);
  const n = bin.length >> 1;
  const f = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
    if (v >= 0x8000) v -= 0x10000;
    f[i] = v / 32768;
  }
  const ab = c.createBuffer(1, n, RATE);
  ab.getChannelData(0).set(f);
  const src = c.createBufferSource();
  src.buffer = ab;
  src.connect(analyser!);
  const at = Math.max(nextTime, c.currentTime + 0.04);
  src.start(at);
  nextTime = at + ab.duration;
  sources.push(src);
  src.onended = () => {
    sources = sources.filter((x) => x !== src);
    maybeFinish();
  };
  if (app.voice.phase === "thinking") setPhase("speaking");
}

/** Siradaki cumleleri sirayla TTS'e gonderir (akis gercek zamandan hizli; calma sirasi korunur). */
async function pump(): Promise<void> {
  if (pumping) return;
  pumping = true;
  while (queue.length && speaking) {
    const text = queue.shift()!;
    const id = ++sayId;
    liveIds.add(id);
    app.voice.text = text;
    emit("voice");
    try {
      await invokeRaw("tts_say", { id, text, model: app.settings.voiceModel, speed: app.settings.voiceSpeed });
    } catch (e) {
      speaking = false;
      queue = [];
      info(String(e), 4000);
    }
  }
  pumping = false;
  maybeFinish();
}

function enqueue(text: string): void {
  const t = speakable(text);
  if (!t || spokenChars >= MAX_SPOKEN) return;
  spokenChars += t.length;
  queue.push(spokenChars >= MAX_SPOKEN ? `${t} ${S.restOnScreen}` : t);
  pump();
}

function feed(delta: string, final: boolean): void {
  if (!speaking) return;
  buf += delta;
  // Ilk parca hemen baslasin diye kisa (8), sonrakiler daha uzun parcalar.
  const [parts, rest] = takeSentences(buf, final, spokenChars ? 40 : 8);
  buf = rest;
  parts.forEach(enqueue);
}

function maybeFinish(): void {
  if (!speaking || !replyDone || pumping || queue.length || sources.length) return;
  speaking = false;
  if (app.voice.phase === "speaking" || app.voice.phase === "thinking") setPhase("idle", "");
}

/** Konusmayi ve bekleyen seslendirmeyi keser. */
export function stopSpeaking(): void {
  speaking = false;
  queue = [];
  buf = "";
  liveIds.clear();
  call("tts_stop");
  sources.forEach((s) => {
    try {
      s.stop();
    } catch {
      /* zaten bitmis */
    }
  });
  sources = [];
  nextTime = 0;
  if (app.voice.phase === "speaking" || app.voice.phase === "thinking") setPhase("idle", "");
}

/** Bir metni (hatirlatma vb.) dogrudan okur; `force` sesli yanit kapaliyken de okur (Dinle dugmesi). */
export function say(text: string, force = false): void {
  if (!app.settings.voiceReply && !force) return;
  stopSpeaking();
  speaking = true;
  replyDone = true;
  spokenChars = 0;
  setPhase("speaking", text);
  enqueue(text);
}

let pttActive = false; // konusma tusu basili tutuluyor

async function listen(ptt = false): Promise<void> {
  const a = app.assistant;
  if (!a.has_key) return info(S.needKey, 4000);
  if (!a.connected) return info(S.notReady);
  stopSpeaking();
  window.clearTimeout(infoTimer);
  setPhase("listening", "");
  if (app.settings.voiceReply) call("tts_start"); // modeller dinlerken isinsin
  let text = "";
  try {
    text = await invokeRaw<string>("voice_listen", { language: lang(), ptt });
  } catch (e) {
    if (String(e).includes("MIC_MUTED")) return micMuted();
    return info(String(e), 4500);
  }
  if (!text) return info(S.didntHear);
  if (app.busy) return info(S.busyNow);
  setPhase("thinking", text);
  speaking = app.settings.voiceReply;
  replyDone = false;
  buf = "";
  spokenChars = 0;
  const reply = await ask(text);
  replyDone = true;
  if (speaking) feed("", true);
  else if (reply) info(reply.replace(/\s+/g, " ").slice(0, 140), 5000);
  else setPhase("idle", "");
  maybeFinish();
}

/** Mikrofon Windows'ta sessizde: nedeni soyle, istenirse ac ve dinlemeye basla. */
function micMuted(): void {
  pttActive = false;
  setPhase("idle", "");
  notify({
    key: "mic", icon: "mic", color: "#FC4E4E", style: "ripple", title: S.micOffTitle, sub: S.micOffSub,
    actions: [
      { label: S.cancel, run: () => dismiss("mic") },
      {
        label: S.micOn, primary: true,
        run: async () => {
          dismiss("mic");
          try {
            await invokeRaw("mic_unmute");
            listen();
          } catch (e) {
            info(String(e), 4000);
          }
        },
      },
    ],
    ttl: 0,
  });
}

/** Konusma tusu basildi: bas-konus baslar; konusurken basmak susturup dinlemeye gecer. */
function keyDown(): void {
  const p = app.voice.phase;
  if (p === "listening") return void call("voice_stop_listen"); // eller-serbest dinlemeyi bitir
  if (p === "transcribing") return;
  if (p === "speaking" || p === "thinking") stopSpeaking();
  if (app.voice.phase === "thinking") return; // cevap sessiz bekleniyor
  pttActive = true;
  listen(true);
}

/** Tus birakildi: uzun basista gonder; kisa basista eller-serbest (sessizlikte biter). */
function keyUp(ms: number): void {
  if (!pttActive) return;
  pttActive = false;
  call(ms < 350 ? "voice_handsfree" : "voice_stop_listen");
}

/** Ayardaki konusma tusunu kaydeder (kisayol is parcacigi hazir olana kadar dener). */
export async function applyVoiceKey(tries = 10): Promise<void> {
  try {
    await invokeRaw("voice_set_key", { key: app.settings.voiceKey });
  } catch {
    if (tries > 0) window.setTimeout(() => applyVoiceKey(tries - 1), 500);
  }
}

/** Kisayol / mikrofon dugmesi / ses kartina tiklama. */
export function toggleVoice(): void {
  const p = app.voice.phase;
  if (p === "listening") return void call("voice_stop_listen");
  if (p === "transcribing") return;
  if (p === "speaking" || (p === "thinking" && speaking)) return stopSpeaking();
  if (p === "thinking") return;
  listen();
}

type VoiceSettings = "voiceReply" | "voiceModel" | "voiceSpeed" | "voiceKey" | "pcBrief" | "pcAlerts";
export function setVoice(patch: Partial<Pick<typeof app.settings, VoiceSettings>>): void {
  Object.assign(app.settings, patch);
  save.settings();
  emit("settings");
  if (patch.voiceKey) applyVoiceKey(0);
}

export function voiceTest(): void {
  say(S.voiceSample, true);
}

export function initVoice(): void {
  replyHooks.delta = (t) => feed(t, false);
  replyHooks.cancel = stopSpeaking;
  replyHooks.cron = (t) => say(`${S.reminder}. ${t}`);
  on<{ phase: "down" | "up"; ms: number }>("halo://voice-key", (k) => (k.phase === "down" ? keyDown() : keyUp(k.ms)));
  on<string>("halo://voice-key-error", (k) => info(S.keyBusy(S.keyNames[k] ?? k), 4500));
  applyVoiceKey();
  on<{ v: number }>("halo://voice-level", (l) => {
    if (app.voice.phase === "listening") app.voice.level = l.v;
  });
  on<string>("halo://voice-phase", (p) => app.voice.phase === "listening" && setPhase(p as VoicePhase));
  on<{ id: number; pcm: string }>("halo://tts", (c) => {
    if (liveIds.has(c.id) && speaking) playChunk(c.pcm);
  });
}
