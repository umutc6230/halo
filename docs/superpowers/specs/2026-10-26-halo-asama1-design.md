# Halo Asama 1 - Nusa birebir notch (tasarim)

Tarih: 2026-10-26. Kaynak olcu/hareket: `docs/nusa-ref/NUSA-MOTION.md` (Nusa v1.0.0 statik analiz + 60 fps video dogrulamasi).

## Hedef

Nusa'nin gorunumu, olculeri ve hareketi ile ayirt edilemeyen bir Windows notch'u. AI asistani (Asama 2-3) bu kabugun ustune eklenecek; bu asamada yok.

## Kapsam

Var: notch kabugu (yay fizigi, iki asamali hover, kulakli sekil, jole), 5 sekme (Muzik, Pomodoro, Water, Shelf, Todo), sarki sozu paneli, kapali haller (saat+sarj, pomodoro kuresi, soz seridi, minimal cizgi), HUD (ses, Caps Lock), bildirim balonu (su, pomodoro, gorev, sarj), tepsi menusu (Windows ile baslat, Minimal notch, Dil, Hakkinda, Cikis).

Yok (sonraki asama): maskot (gorsel referans yok), Bluetooth kulaklik balonu, raf'tan disari surukleme, sentezlenmis bildirim sesi, dil degisti HUD'u.

## Mimari

- Tek saydam, kenarliksiz, her zaman ustte, gorev cubugunda gorunmeyen pencere (640x220 mantiksal), birincil monitorun ust ortasinda.
- Rust `window.rs`: 16 ms'de imlec konumu -> arayuze `halo://cursor`; arayuzun bildirdigi hit dikdortgeni disinda `set_ignore_cursor_events(true)` (tiklamalar alttaki pencereye gecer). On plandaki pencere buyutulmus/tam ekransa `halo://fullscreen`.
- Rust `media.rs` (GSMTC), `lyrics.rs` (lrclib + disk cache), `system.rs` (pil/sarj, ses seviyesi, Caps Lock - hook yok, yoklama), `store.rs` (atomik JSON), `shelf.rs`, `tray.rs`, `autostart.rs` (HKCU Run).
- Arayuz: `spring.ts` (Nusa yay motoru birebir), `geometry.ts` (durum boyutlari, sekil path'i), `notch.ts` (durum makinesi + cizim dongusu), `views/*.ts` (her ekran ayri), `strings.ts` (TR/EN).

## Hareket (NUSA-MOTION.md'den, degistirilmez)

- Yay: `dt=min(dt,0.05)`, 4 ms alt adim, `v += (-k(x-hedef) - c v)h; x += v h`.
- Gecis k/c: {1,2}<->4: 110/15.5; 1<->2: 200/29; digerleri 230/19.
- Durum boyutlari: 0 300x34 (soz seridi), 1 150x30, 2 44x4, 3 160x34 (yaklasma), 4 310x60 (bildirim), 5 320x36 (HUD), 6 420x140 (sarki sozu acikken 520x140).
- Sekil: `t=clamp((h-30)/110)`, `r=min(14+18t, h/2, w/2)`, `e=10+12t`; jole `w*(1+0.035p)`, `h*(1-0.06p)`.
- Hover: yaklasma -> durum 3; notch'a degme -> durum 6. Sekme gecisi: yatay kayma 32 px, k 420 c 41, yeni icerik %50 -> %100 opaklik.
- Soz seridi satir gecisi: yeni satir +9 px asagidan, eski -9 px yukari, ~0.2/0.35 sn.

## Veri

`%APPDATA%\halo\{settings,todo,water,pomodoro}.json` atomik yazim. Raf: `%LOCALAPPDATA%\halo\Shelf`. Sozler: `%APPDATA%\halo\lyrics\*.json`.

## Hata yonetimi

Medya/sozler/ses API'leri basarisiz olursa ilgili ekran bos durumunu gosterir ("Medya yok", "Soz bulunamadi"); uygulama cokmez. Disk yazimi basarisizsa son gecerli dosya korunur (tmp + rename).

## Test

- vitest: yay motoru (Nusa videosundan olculen egrilerle < 3 px), geometri formulleri, gecis tablosu, su hesaplari (36 hatirlatma, 56 ml, 3 dolum), pomodoro, LRC ayristirma (TS tarafinda gosterim icin).
- cargo test: LRC ayristirma, store atomik yazim, raf ad dogrulama, autostart komut uretimi.
- Gorsel: Halo ekran goruntusu vs `docs/nusa-ref/ekranlar` (kullanici yan yana test eder).
