// PC durumu icin saf yardimcilar (tarayici/IPC bagimliligi yok; testlenebilir).
import { S } from "./strings";

export interface Disk { name: string; total_gb: number; free_gb: number }
export interface PcStatus {
  disks: Disk[];
  mem_total_gb: number;
  mem_used_pct: number;
  cpu_pct: number;
  battery_pct: number;
  charging: boolean;
  has_battery: boolean;
  uptime_h: number;
}

const lastAt: Record<string, number> = {};

/** Ayni uyari icin bekleme suresi dolduysa true (ve sayaci kurar). */
export function cooldown(key: string, ms: number, now = Date.now()): boolean {
  if (now - (lastAt[key] ?? -Infinity) < ms) return false;
  lastAt[key] = now;
  return true;
}

export function lowDisks(s: PcStatus): Disk[] {
  return s.disks.filter((d) => d.total_gb > 0 && (d.free_gb < 10 || d.free_gb / d.total_gb < 0.08));
}

/** Sesli rapor: rakamlar TTS'in dogal okuyacagi bicimde ("yuzde", "gigabayt"). */
export function briefText(s: PcStatus): string {
  const parts = [S.briefHead];
  for (const d of s.disks) parts.push(S.briefDisk(d.name.replace(":", ""), Math.round(d.free_gb)));
  parts.push(S.briefMem(s.mem_used_pct, s.cpu_pct));
  if (s.has_battery) parts.push(S.briefBat(s.battery_pct, s.charging));
  return parts.join(" ");
}

