import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  listeners: new Map<string, (value: any) => void>(),
  invoke: vi.fn(async (_cmd: string, _args?: unknown) => undefined),
}));
vi.mock("../src/ipc", () => ({
  call: vi.fn(async () => undefined), invokeRaw: ipc.invoke,
  on: async (name: string, cb: (value: any) => void) => { ipc.listeners.set(name, cb); return () => {}; },
}));
vi.mock("../src/sound", () => ({ play: vi.fn() }));

let a: typeof import("../src/app");
const event = (kind: string, turn: string, text = "") => ipc.listeners.get("halo://assistant")!({kind, turn, text});

beforeEach(async () => {
  vi.resetModules(); vi.useFakeTimers();
  vi.stubGlobal("window", { setTimeout, clearTimeout, dispatchEvent: vi.fn() });
  ipc.invoke.mockReset(); ipc.invoke.mockResolvedValue(undefined); ipc.listeners.clear();
  a = await import("../src/app");
  await a.boot();
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("asistan is yasam dongusu", () => {
  it("istek kimligini gonderir, eski ve kimliksiz cevaplari yeni ise karistirmaz", async () => {
    const result = a.ask("Raporu oku");
    const id = a.app.activeTask;
    await Promise.resolve();
    expect(ipc.invoke).toHaveBeenCalledWith("assistant_send", expect.objectContaining({ id, text: "Raporu oku" }));
    event("delta", "old-task", "eski"); event("end", "user");
    expect(a.app.busy).toBe(true);
    expect(a.app.chat).toHaveLength(1);
    event("delta", id, "Yanit"); event("end", id);
    expect(await result).toBe("Yanit");
    expect(a.app.busy).toBe(false);
    event("delta", id, "gec mesaj");
    expect(a.app.chat.at(-1)?.text).toBe("Yanit");
  });
  it("Durdur motor teyidine kadar bekler ve sesi keser", async () => {
    const stop = vi.fn(); a.replyHooks.cancel = stop;
    const result = a.ask("Uzun is"); const id = a.app.activeTask;
    await Promise.resolve(); await a.cancelTask();
    expect(ipc.invoke).toHaveBeenCalledWith("assistant_cancel", {id});
    expect(a.app.busy).toBe(true); expect(a.app.stopping).toBe(true); expect(stop).toHaveBeenCalled();
    event("cancelled", id);
    expect(await result).toBeUndefined(); expect(a.app.busy).toBe(false);
  });
  it("iptal gonderilemezse isi bitmis saymaz, tekrar denenebilir", async () => {
    const result = a.ask("Uzun is"); const id = a.app.activeTask;
    await Promise.resolve(); ipc.invoke.mockRejectedValueOnce(new Error("Baglanti yok"));
    await a.cancelTask(); expect(a.app.busy).toBe(true); expect(a.app.stopping).toBe(false);
    await a.cancelTask(); expect(a.app.stopping).toBe(true);
    event("cancelled", id); await result;
  });
  it("calisirken yeni sohbet acmaz; sohbet komutu hatasinda gecmisi silmez", async () => {
    const result = a.ask("Bekle"); const id = a.app.activeTask;
    await Promise.resolve(); await a.newChat();
    expect(ipc.invoke).not.toHaveBeenCalledWith("assistant_new_chat");
    event("end", id); await result;
    ipc.invoke.mockRejectedValueOnce(new Error("Kayit yok")); await a.newChat();
    expect(a.app.chat[0].text).toBe("Bekle");
  });
  it("alti dakika zaman asiminda arka uca iptal yollar", async () => {
    const result = a.ask("Bekle"); const id = a.app.activeTask;
    await Promise.resolve(); await vi.advanceTimersByTimeAsync(6 * 60_000);
    expect(ipc.invoke).toHaveBeenCalledWith("assistant_cancel", {id});
    expect(a.app.busy).toBe(true);
    event("cancelled", id); await result;
  });
});
