# Halo - DURUM

guncel: 2026-10-26 | son arac: Claude Code (Opus 5.5) | dal: main

## Ne
Ekranin ust ortasinda yasayan, Nusa'nin gorunum ve hareketini birebir tasiyan kisisel notch (Tauri 2 + TS). Sonraki asamalarda sesli + yazili AI asistani.

## Calistir / test
- `npm install` sonra `npm run tauri dev`
- `npm test` (vitest, 18 test) + `cargo test --manifest-path src-tauri/Cargo.toml` (9 test)
- Referans: `docs/nusa-ref/` (yerel; kaynak `Documents\nusa-referans`)

## Asamalar
- [x] Nusa analizi: yay fizigi, olculer, renkler, video dogrulamasi (`docs/nusa-ref/NUSA-MOTION.md`)
- [x] Asama 1 iskelet: pencere, imlec/hit, yay motoru, sekil, iki asamali hover
- [x] Sekmeler: Muzik (+520 soz paneli), Pomodoro, Water (ana/grafik/ayarlar), Raf, Gorev
- [x] Kapali haller: saat+sarj, pomodoro kuresi, soz seridi, cizgi; HUD ses/Caps; bildirim balonu
- [x] Tepsi: Windows ile baslat, Minimal, Dil TR/EN, Hakkinda (urun sahibi atfi), Cikis
- [ ] Gorsel ince ayar turu (kalan sekmeler, soz paneli, HUD, bildirim) + 60 fps olcumu
- [x] Maskot: 15 sn hareketsizlikte iki goz, bakinma, uyku + "z", dokununca ^ ^ ve el sallama (Ghidra: FUN_1400015ee/14002c375/1400394a7/140038f0f)
- [ ] Asama 2: AI sohbet (OpenRouter) + ses (OpenAI STT/TTS)
- [ ] Asama 3: PC komutlari + ekrani gorme

## Son oturum (2026-10-26)
Nusa incelendi (temiz), Ghidra ile hareket sabitleri cikarildi, 60 fps video ile dogrulandi. Halo Asama 1 yazildi ve calisiyor. Ilk karsilastirma: boyutlar ve hover egrisi Nusa ile kare kare ayni. Ekrana ~30 fps yansima sorunu icin golge filtresi kaldirildi, GPU katmani eklendi; olcum kilit ekrani yuzunden yarim kaldi.

## Siradaki adim
1. 60 fps'i tekrar olc (hover kaydi, tekrar eden kare orani < %15 olmali).
2. Muzik calarken soz seridi + 520 soz paneli, HUD (ses/Caps), bildirim (tepside "Test: bildirim") karsilastirmasi.
3. Kullanici yan yana test eder; geri bildirime gore ince ayar.

## Acik sorunlar
- Maskot: goz dolgu rengi (beyaz), el sallama hizi, "z" punto ve maskot yaylarinin k/c degerleri koddan tam cikarilamadi; makul degerler kullanildi, Nusa ile yan yana dogrulanmali.
- Raf'tan disari surukleme yok; bildirim sesi yok; Bluetooth balonu yok.
- Tam ekran kurali Nusa'nin gozlenen davranisina gore tahmin; kullanici dogrulamali.

## Dokunulmayacak kararlar
- Hareket sayilari NUSA-MOTION.md'den gelir; tahminle degistirilmez.
- Klavye hook'u kurulmaz.
