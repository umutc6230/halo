# Halo - Proje Rehberi

## Mimari

- Tek saydam pencere (640x220 mantiksal), birincil monitorun ust ortasi. Notch disi tiklamalar alttaki pencereye gecer (`set_ignore_cursor_events`).
- Rust (`src-tauri/src`):
  - `window.rs`: konumlandirma, 16 ms imlec yoklama (`halo://cursor`), hit dikdortgeni, on plan pencere notch'u kapliyor mu (`halo://fullscreen`).
  - `system.rs`: pil/sarj, ses seviyesi (IAudioEndpointVolume yoklama), Caps Lock (GetKeyState). Klavye hook'u YOK.
  - `media.rs`: GSMTC (calan sarki, kapak data URL, konum tahmini, oynat/duraklat/ileri/geri).
  - `lyrics.rs`: lrclib `/api/get` -> `/api/search`, LRC ayristirma, `%APPDATA%\halo\lyrics` cache.
  - `store.rs`: `%APPDATA%\halo\{settings,todo,water,pomodoro}.json`, atomik yazim, ad beyaz listesi.
  - `shelf.rs`: `%LOCALAPPDATA%\halo\Shelf`, guvenli ad kontrolu.
  - `tray.rs`, `autostart.rs` (HKCU Run, PhoneShare'den uyarlama).
  - `RESYNC` bayragi: arayuz dinleyicileri baglaninca yoklayicilar son degerleri yeniden gonderir (ilk olaylar kaybolmasin).
- Arayuz (`src`):
  - `spring.ts`: Nusa yay motoru (4 ms alt adim, dt<=0.05, durma esigi, on ayarlar).
  - `geometry.ts`: durum boyutlari, gecis k/c tablosu, hit payi, sekil path'i, jole.
  - `notch.ts`: durum makinesi, iki asamali hover (yaklasma -> 250 ms -> panel), katman alfa yaylari, kirpma.
  - `app.ts`: durum merkezi + kayit + bildirim kuyrugu + saniyelik isler (pomodoro, su, gorev zamani, gun donumu).
  - `views/*`: header (ortak ust satir), compact (soz seridi, bildirim, HUD), panel (sekmeler), music (+520 soz paneli), pomo, water, shelf, todo, about.

## Klasor haritasi

- `docs/superpowers/specs/`: tasarim dokumani.
- `docs/nusa-ref/` (git disi): Nusa olculeri `NUSA-MOTION.md`, referans ekranlar, animasyon seritleri.
- `tests/`: vitest (yay egrileri Nusa videosuna karsi, geometri, mantik, arc).

## Kararlar

- Animasyonlar CSS gecisiyle degil yay fizigiyle; sayilar NUSA-MOTION.md'den, tahminle degistirilmez.
- Klavye hook'u kurulmaz; ses ve Caps Lock yoklanir.
- Tam ekran kurali: on plandaki pencere ekranin ust kenarina dayanip notch'un altini kapliyorsa (ve ekranin yarisindan genisse) ince cizgi.
- Gölge filtresi kullanilmaz (her karede bulaniklik hesabi kareyi ~30 fps'e dusuruyordu); katmanlar `will-change` ile ayri GPU katmani.
- Metinler TR varsayilan, tepsiden EN (Nusa ile yan yana karsilastirma icin).

## Dogrulama bulgulari (2026-10-26)

- Boyutlar Nusa ile piksel ayni: cizgi 56x5, panel 566x175 (fiziksel, DPI 1.25).
- Hover acilisi kare kare: asama 2 her ikisinde 17. karede basliyor; tepe 184 vs 185 (h), 590 vs 590 (w).
- Ilk surumde ekrana ~30 fps yansiyordu (rAF 60); golge filtresi kaldirildi, olcum kilit ekrani yuzunden yarim kaldi.

## Asistan (nanobot)

- Kurulum: `%LOCALAPPDATA%\halo\nanobot-venv` (nanobot-ai 0.3.5 wheel, hash PyPI ile ayni, `--only-binary`); `aiohttp` API icin ayrica.
- Ayar: `%APPDATA%\halo\nanobot\config.json` (OpenRouter `${HALO_OPENROUTER_KEY}`, API `127.0.0.1:8900` + `${HALO_NANOBOT_KEY}`, `tools.exec.enable=false`, `restrictToWorkspace`, `disabledSkills: clawhub, update-setup, skill-creator, tmux, github`).
- Halo (`assistant.rs`) nanobot'u gorunmez baslatir/kapatir; anahtarlari yalniz alt surece verir; `api.key` bir kez uretilir.
- Taranmis PDF (`/Font` yok): `Windows.Data.Pdf` ile ilk 10 sayfa PNG'ye cevrilip gorsel modele gider.
- Guvenlik tarama raporu (2026-10-26): telemetri/sizinti/eval yok; riskli: clawhub (npx --yes ...@latest), exec (Windows'ta sandbox yok) -> kapatildi.
