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

## Asistan (nanobot gateway)

- Kurulum: `%LOCALAPPDATA%\halo\nanobot-venv` (nanobot-ai 0.3.5 wheel, hash PyPI ile ayni, `--only-binary`); `aiohttp` ayrica.
- Halo surec olarak `python -m nanobot gateway --foreground` calistirir (eski `serve` modunda cron yoktu). Surec bir Windows is nesnesine baglanir: Halo kapaninca/cokunce nanobot da kapanir.
- Portlar: saglik `127.0.0.1:8900/health`, WebSocket `127.0.0.1:8901` (client_id `halo`, `allowFrom: ["halo"]`).
- Ayar `%APPDATA%\halo\nanobot\config.json`: Halo her acilista yonettigi alanlari yazar (`managed_config`), kullanicinin ekledikleri (ornegin e-posta kanali) korunur. Zorunlu: `tools.exec.enable=false`, `tools.cliApps.enable=false`, `restrictToWorkspace`, `api` blogu silinir.
- Model degisikligi config'e yazilir; nanobot dosyayi izler, sonraki turda gecerli (yeniden baslatma yok). Anahtar degisince gateway yeniden baslatilir (anahtar ortam degiskeninden okunur).
- Kimlik: `api.key` (yerel statik token) -> `GET /webui/bootstrap` ile kisa omurlu `token` (webui yetkili WS) + `api_token` (HTTP okuma). Gorev listesi HTTP `GET /api/webui/automations`; sil/durdur/calistir yalnizca WS `webui_request` (`automation.delete|enable|disable|run`, payload `{id}`) ile, cevap `webui_response`.
- Sohbet: sabit `chat.id` (`halo-<hex>`), `attach` + `message`. Delta olaylari tur kimligi tasimaz; `goal_status: running` tasir (cron turlari `cron:<id>:...`). Cron cevabi Halo'da bildirim + sohbet satiri olur.
- nanobot modele saati vermiyor: Halo her mesajin sonuna `[Halo: su an YYYY-MM-DD HH:MM Gun (TZ)]` ekler (yoksa model ornek tarihi kopyaliyordu).
- Ek siniri: mesaj basina 4 dosya, dosya basina 6 MB; taranmis PDF (`/Font` yok) en fazla 4 sayfa PNG olarak gider (`Windows.Data.Pdf`).
- OpenRouter anahtari: DPAPI ile `%APPDATA%\halo\openrouter.key`; yoksa `OPENROUTER_API_KEY` (tirnaklari temizlenir). Model listesi `%APPDATA%\halo\models.json` (24 sa taze, atomik, ag hatasinda eski liste + uyari). Test: arac tanimli kisa istek, sure + maliyet (`usage.include`).
- Guvenlik tarama raporu (2026-10-26): telemetri/sizinti/eval yok; riskli: clawhub (npx --yes ...@latest), exec (Windows'ta sandbox yok), run_cli_app (katalogdan kurulum) -> kapatildi.
