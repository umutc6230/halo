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

## Ses (sesli asistan)

- Dinleme: Rust WASAPI (`voice.rs`), 16 kHz mono int16 (AUTOCONVERTPCM), enerji tabanli sessizlik algilama (ilk 300 ms gurultu ogrenme, ~1,1 sn sessizlikte biter, 6 sn konusma yoksa vazgecer, 30 sn sinir).
- Yaziya cevirme: OpenRouter `audio/transcriptions`, `openai/gpt-4o-mini-transcribe` (olculdu: 1,7 sn, ~$0.0003, Turkce birebir; whisper-1 2,5 sn).
- Seslendirme: `~/projects/tts-studyo` (Antalia/EMA) Halo tarafindan 8790 portunda gorunmez baslatilir (8765'i PhoneShare kullaniyor), is nesnesine bagli. `/api/tts/stream` PCM'i Rust 8 KB parcalar halinde `halo://tts` ile yollar, arayuz Web Audio ile sirali calar. Ilk ses ~0,75 sn (Antalia isindiktan sonra; isinma ~19 sn, ilk kullanimda dinlerken baslar).
- Cevap akarken `speech.ts` cumlelere boler (ilk parca kisa), markdown/kod/link ayiklanir, 900 karakterden sonrasi "Devami ekranda".
- Kisayol Ctrl+Alt+Bosluk (`RegisterHotKey`, hook degil). Ses karti notch'ta bildirim boyutunda (St.Bubble), bildirimden once gelir.

## E-posta ve PC kontrolu (MCP + onay katmani)

- Onay ucu: Rust `approval.rs`, 127.0.0.1:8902 `POST /approve` (Bearer `approval.key`), notch'ta Onayla/Reddet, 120 sn'de cevap yoksa red.
- E-posta: kendi MCP betigi `resources/mcp/halo_mail.py` (IMAP PEEK ile listele/oku/ara, SMTP gonder; gonderme onayli). Hesap `%APPDATA%\halo\mail.json` + DPAPI `mail.key`; sifre config'e yazilmaz (`${HALO_MAIL_PASS}` ortamdan). nanobot'un kendi email kanali KULLANILMAZ (gelen her maili komut sayip otomatik cevapliyor). Outlook/Hotmail sifreli IMAP kabul etmiyor (OAuth gerekir).
- PC kontrolu: Windows-MCP 0.8.8 (commit cef52ec, tarandi), `%LOCALAPPDATA%\halo\windows-mcp` + `winmcp-venv` (Python 3.14, `uv sync --frozen`). Telemetri kapali (`ANONYMIZED_TELEMETRY=false`, `POSTHOG_API_KEY` bos). `install` alt komutu (zamanlanmis gorev) kullanilmaz.
- Ara katman `resources/mcp/halo_pc.py`: serbest (ekran okuma, bekleme, listeleme/okuma), oturum (tiklama/yazma/kisayol/uygulama; ilk onaydan sonra 5 dk), her seferinde (PowerShell, kayit defteri yazma/silme, dosya yazma/silme/tasima, surec sonlandirma, exe calistirma). Bilinmeyen arac en siki sinifa duser.
- Betikler Halo'ya gomulu (`include_str!`), her acilista `%APPDATA%\halo\mcp\` altina yazilir. Testler: `cd src-tauri/resources/mcp && python -m pytest` (30 test, %84).

## Onay ve runtime duzeltmesi (2026-10-27)

- `src/views/approval.ts`: bildirimden ayri FIFO onay paneli, mevcut 420x140 olcusu, tam metin kaydirma, klavye odagi. `approval-done` olayi istegi kaldirir; ses/bildirim onayi gizleyemez.
- Mail tek aliciya normalize edilir; birden fazla alici reddedilir. Onay ve SMTP ayni aliciyi kullanir. Govde/konu/yanit kimligi tam gosterilir.
- PC onayi tum JSON argumanlarini gosterir. Rust metni kesmez. 16 KiB asan islem reddedilir; HTTP basligi govdeden ayri cozulur (parcali UTF-8 hatasi giderildi).
- `runtime.rs`: ortam degiskeni > runtime.json > EXE yani runtime > LocalAppData > eski TTS proje yolu. Hatali acik secimde sessiz fallback yok. `runtime_status` yalniz dosya mevcudiyetini raporlar.
- `docs/KURULUM.md` mevcut kurulum sinirlarini ve konfigurasyonu anlatir. Runtime/model paketlemesi halen ayri dagitim isidir.
- Kaynakli asistan gelistirme onerileri `docs/ASISTAN-YOL-HARITASI.md` icinde; ilk asama asagida.
- Dogrulama: 34 TS + 37 Python + 32 Rust; Python toplam kapsam %80,8. Browser test fixture: `tests/ui/approval.html` (yalniz Vite dev, mock IPC).

## Kisisel asistan ilk asama (2026-10-28)

- `tasks.rs`: atomik JSON gunlugu, son 100 is. Istek/yanit en cok 64 bin karakter, en cok 100 arac olayi; arama/SQLite ve kullanici hafizasi bu asamada yok. Delta bellekte birikir, arac/son durumda diske kaydolur; ani cokus son kismi kaybedebilir.
- Durumlar: running/stopping/answered/failed/cancelled/interrupted. answered yalniz yanit alindigini belirtir; dis islem kaniti sayilmaz. Bozuk dosyanin ustune yazilmaz, yeni is engellenir.
- `assistant_send` istemci UUID'sini nanobot'a `webui:true, turn_id` ile verir. Arayuz yalniz etkin kimligi kabul eder, cron ayri kalir. Ayni anda tek on plan isi, yinelenen kimlik reddi; WebView yenilenince etkin is geri baglanir.
- `assistant_cancel`: ayni sohbete tam `/stop`, kontrol kimligi `stop-<id>`. stopping sirasindaki asil tur sonu yeterli degil; motorun kimlikli `Stopped N task(s).` / `No active task to stop.` cevabi beklenir. Iptal dis islemleri geri almaz.
- Durdur bekleyen onaylarin tamamini reddeder (onay protokolunde gorev kimligi yok); iptal sirasinda yeni onay da reddedilir. Bu nedenle ayni anda bekleyen cron onayi da reddedilebilir. Goreve bagli onay protokolu sonraki asama.
- Baglanti/kapanis kesintisinde otomatik tekrar yok, dis sonuc belirsiz olarak kaydedilir. 6 dk arayuz zaman asimi gercek iptal ister. Yeni sohbet etkin is varken engellenir.
- `tests/assistant.test.ts`, Rust journal/protokol testleri ve `tests/ui/assistant.html` test fixture'i eklendi. 39 TS + 39 Rust testi gecti. 2026-10-29 kurulu EXE uctan uca: gercek Durdur motor teyidiyle cancelled, sonraki istek HALO_TEST_OK ile answered; yeniden baslatmada iki gunluk kaydi ve sohbet korundu. d793271 kaynakli 0.1.0 NSIS kuruldu (exit 0), Release yenilendi.

