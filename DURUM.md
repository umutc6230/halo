# Halo - DURUM

guncel: 2026-10-27 | son arac: Codex | dal: main

## Ne
Ekranin ust ortasinda yasayan, Nusa'nin gorunum ve hareketini birebir tasiyan kisisel notch (Tauri 2 + TS). Sonraki asamalarda sesli + yazili AI asistani.

## Calistir / test
- Kurulu surum: `%LOCALAPPDATA%\Programs\Halo\Halo.exe` (Baslat menusu: Halo). Guncellemek: `npm run tauri build -- --no-bundle` sonra `targetelease\halo.exe`'yi oraya kopyala (Halo kapaliyken).
- `npm install` sonra `npm run tauri dev`
- `npm test` (vitest, 31 test) + `pytest` (src-tauri/resources/mcp, 30 test) + `cargo test --manifest-path src-tauri/Cargo.toml` (26 test)
- Referans: `docs/nusa-ref/` (yerel; kaynak `Documents\nusa-referans`)

## Asamalar
- [x] Nusa analizi: yay fizigi, olculer, renkler, video dogrulamasi (`docs/nusa-ref/NUSA-MOTION.md`)
- [x] Asama 1 iskelet: pencere, imlec/hit, yay motoru, sekil, iki asamali hover
- [x] Sekmeler: Muzik (+520 soz paneli), Pomodoro, Water (ana/grafik/ayarlar), Raf, Gorev
- [x] Kapali haller: saat+sarj, pomodoro kuresi, soz seridi, cizgi; HUD ses/Caps; bildirim balonu
- [x] Tepsi: Windows ile baslat, Minimal, Dil TR/EN, Hakkinda (urun sahibi atfi), Cikis
- [x] GUI test turu (fare/klavye ile): 60 fps, ses HUD, balon dalgasi, kapsul ses dalgasi, maskot (isilti/uyku/uyanma), su grafigi, raftan Gezgin'e surukleme, Hakkinda, acilis pop, cikista nanobot kapanisi
- [x] Maskot: 15 sn hareketsizlikte iki goz, bakinma, uyku + "z", dokununca ^ ^ ve el sallama (Ghidra: FUN_1400015ee/14002c375/1400394a7/140038f0f)
- [x] Asistan (nanobot 0.3.5, OpenRouter, claude-haiku-5.5): Asistan sekmesi (akan cevap, markdown, kopyala), raf eylemleri (Ac/Metni cikar/Ozetle/Cevir/Sor), taranmis PDF -> Windows.Data.Pdf ile sayfa resmi -> OCR, web arama
- [x] Nusa ekleri: BT/ag/sarj balonlari (halka), dil HUD, bildirim melodileri (FUN_140015523), balon dalga ikonlari, acilis pop, golge, kapsul canli ses dalgasi, maskot isiltisi, su grafigi buyume, raftan disari surukleme
- [x] Asistan tam entegre (nanobot gateway): cron/hatirlatma, heartbeat, oturum; ayarlar: OpenRouter anahtari (DPAPI), model listesi (cache + Yenile + arama), model degistir, Test; Gorevler (calistir/durdur/sil); Yeni sohbet
- [x] Ses: Ctrl+Alt+Bosluk/mikrofon, OpenRouter tanima, TTS Studyo (Antalia/EMA) ile cumle cumle seslendirme, ses karti, Ses ayarlari
- [x] E-posta (kendi MCP araci, gonderme onayli) + onay katmani
- [x] PC kontrolu: Windows-MCP + Halo onay ara katmani
- [x] Sohbet gecmisini acilista geri yukle

## Son inceleme (2026-10-27, Codex)
- Asama: kaynak incelemesi; uygulama kodu degistirilmedi. Baslangicta calisma agaci temizdi.
- `npm test`: 34/34; `npm run build`: basarili; MCP `python -m pytest -q`: 32/32.
- SMTP mock ile dogrulandi: `mail_send` iki alicida onayda yalniz ilk adresi gosteriyor, To basligina ikisini yaziyor. Gercek mail gonderilmedi.
- Onay ayrintisi Rust'ta 400 karaktere, mail govdesi Python'da 240 karaktere kesiliyor; tam islem/metin inceleme gorunumu yok.
- Dagitim kisiti: nanobot ve Windows-MCP yerel venv'lere, TTS ayri `projects/tts-studyo` projesine bagimli.
- Siradaki adim: alici/onay kapsamini duzeltmek ve ardindan mevcut GUI test listesini uygulamak. Canli GUI bu oturumda denenmedi.

## Onceki oturum (2026-10-26, ses + e-posta + PC kontrolu)
Sesli asistan (WASAPI dinleme, OpenRouter tanima, TTS Studyo seslendirme), sohbet gecmisi geri yukleme, onay katmani, e-posta MCP araci, Windows-MCP (tarandi, kullanici onayiyla kuruldu) + onay ara katmani. Arka uc parcalari tek tek dogrulandi (TTS ilk ses 0,75 sn, tanima 1,7 sn, proxy: arac listesi + serbest arac + onaysiz PowerShell reddi). Ekran kilitli oldugu icin arayuzde HIC denenmedi.

## Siradaki adim
0. Kurulu surumle (Halo.exe) arka uc uctan uca dogrulandi: serbest PC araci (DisplayInventory) onaysiz calisti, PowerShell onay bekledi ve 120 sn sonra reddedildi; zorla kapatmada gateway da kapaniyor.
1. Ekran acilinca arayuz testi: asistan ayarlari (anahtar/model/Test/Gorevler/Ses/E-posta), ses karti + Ctrl+Alt+Bosluk, onay baloncugu (PC kontrolu ve mail gonderme).
2. Gmail uygulama sifresiyle e-posta hesabini ekle ve dene (kullanici).
3. Soz seridi + 520 soz paneli, BT/ag balonlari (gercek cihaz).

## Acik sorunlar
- Maskot: goz dolgu rengi (beyaz), el sallama hizi, "z" punto ve maskot yaylarinin k/c degerleri koddan tam cikarilamadi; makul degerler kullanildi, Nusa ile yan yana dogrulanmali.
- OPENROUTER_API_KEY kullanici ortaminda tirnakli kayitli; Halo nanobot'a temizleyip veriyor.
- nanobot diger araclarin OAuth bilgilerini (Codex/Grok/Copilot) algiliyor; config yalniz OpenRouter kullaniyor.
- BT pil yuzdesi her kulaklikta gelmeyebilir; gercek cihazla denenmedi.
- Notch'a (balon butonu vb.) tiklayinca Halo on plana geciyor; Nusa'da odak calmama (WS_EX_NOACTIVATE) olabilir, kontrol edilmeli.
- Halo zorla oldurulurse nanobot (python) arkada kalir; sonraki acilis onu yeniden kullanir. Normal cikista kapaniyor.
- Masaustu simgeleri gizliyse (HideIcons=1) masaustune birakma olmaz; Windows davranisi.
- Outlook/Hotmail e-postasi icin OAuth yok (yalniz IMAP sifreli hesaplar).
- TTS Studyo ilk isinma ~19 sn (ilk sesli kullanimda gecikme).
- Tam ekran kurali Nusa'nin gozlenen davranisina gore tahmin; kullanici dogrulamali.

## Dokunulmayacak kararlar
- Hareket sayilari NUSA-MOTION.md'den gelir; tahminle degistirilmez.
- Klavye hook'u kurulmaz.
