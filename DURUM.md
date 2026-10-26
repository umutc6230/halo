# Halo - DURUM

guncel: 2026-10-26 | son arac: Claude Code (Opus 5.5) | dal: main

## Ne
Ekranin ust ortasinda yasayan, Nusa'nin gorunum ve hareketini birebir tasiyan kisisel notch (Tauri 2 + TS). Sonraki asamalarda sesli + yazili AI asistani.

## Calistir / test
- `npm install` sonra `npm run tauri dev`
- `npm test` (vitest, 27 test) + `cargo test --manifest-path src-tauri/Cargo.toml` (11 test)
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
- [ ] Ses: OpenAI STT/TTS (bas-konus)
- [ ] PC kontrolu: Windows-MCP (guvenlik taramasi + Halo onay katmani)
- [ ] Asama 3: PC komutlari + ekrani gorme

## Son oturum (2026-10-26, GUI testi)
Fare/klavye ile uctan uca test. Duzeltilenler: balon dalga halkalari gorunmuyordu (CSS opacity SVG niteligini eziyor); raftan disari surukleme hic calismiyordu (WebView2 basmayi aldigi icin `keys` bos -> GetAsyncKeyState; SHCreateDataObject yerine IShellItem BindToHandler(BHID_DataObject)). Eski testten kalan debug exe'li "Windows ile baslat" kaydi silindi.

## Siradaki adim
1. Soz seridi + 520 soz paneli: sozu olan bir sarkiyla dene (lrclib).
2. BT/ag balonlari gercek cihazla (kulaklik bagla/kopar, Wi-Fi kapat/ac).
3. Asistan yol haritasi: model secici (OpenRouter listesi + cache + Test), Windows-MCP (tarama + onay), e-posta, zamanli gorev, ses.

## Acik sorunlar
- Maskot: goz dolgu rengi (beyaz), el sallama hizi, "z" punto ve maskot yaylarinin k/c degerleri koddan tam cikarilamadi; makul degerler kullanildi, Nusa ile yan yana dogrulanmali.
- OPENROUTER_API_KEY kullanici ortaminda tirnakli kayitli; Halo nanobot'a temizleyip veriyor.
- nanobot diger araclarin OAuth bilgilerini (Codex/Grok/Copilot) algiliyor; config yalniz OpenRouter kullaniyor.
- BT pil yuzdesi her kulaklikta gelmeyebilir; gercek cihazla denenmedi.
- Notch'a (balon butonu vb.) tiklayinca Halo on plana geciyor; Nusa'da odak calmama (WS_EX_NOACTIVATE) olabilir, kontrol edilmeli.
- Halo zorla oldurulurse nanobot (python) arkada kalir; sonraki acilis onu yeniden kullanir. Normal cikista kapaniyor.
- Masaustu simgeleri gizliyse (HideIcons=1) masaustune birakma olmaz; Windows davranisi.
- Tam ekran kurali Nusa'nin gozlenen davranisina gore tahmin; kullanici dogrulamali.

## Dokunulmayacak kararlar
- Hareket sayilari NUSA-MOTION.md'den gelir; tahminle degistirilmez.
- Klavye hook'u kurulmaz.
