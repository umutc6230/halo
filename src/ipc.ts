import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export const inTauri = "__TAURI_INTERNALS__" in window;

export async function call<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T | undefined> {
  if (!inTauri) return undefined;
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    console.warn(cmd, e);
    return undefined;
  }
}

export function on<T>(event: string, cb: (payload: T) => void): Promise<UnlistenFn> {
  if (!inTauri) return Promise.resolve(() => {});
  return listen<T>(event, (e) => cb(e.payload));
}

/** Hatayi yutmadan cagirir (kullaniciya hata gostermesi gereken komutlar icin). */
export async function invokeRaw<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!inTauri) throw new Error("Tauri disinda calisiyor.");
  return invoke<T>(cmd, args);
}
