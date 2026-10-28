# Onay paneli tarayici kontrolu

`npm run dev -- --host 127.0.0.1` ile baslatip
`http://127.0.0.1:5183/tests/ui/approval.html` sayfasini ac.
Tauri IPC ve olaylar mock'tur; e-posta, PC veya gercek onay servisi cagrilmaz.
Bu fixture uretim girisine dahil degildir.

Tarayici konsolu/test otomasyonu:

```js
const { app, emit } = await import('/src/app.ts');
app.voice.phase = 'thinking';
emit('voice');
await haloTest.request(1, 'Alici: ali@example.com\n' + 'Uzun satir\n'.repeat(80) + 'SON METIN');
await haloTest.request(2);
```

Kontroller:

- Onay paneli ses kartinin onune gecer. Iki bekleyen istek gorunur.
- Metin kaydirilir; SON METIN gorulur. Metin HTML olarak calistirilmaz.
- Shift+Tab ile icerikten Onayla'ya donulur; Tab odagi panelden kacmaz.
- Onayla veya Reddet yalniz ilk istegin kimligini gonderir; `haloTest.answers` ile gorulur.
- `await haloTest.expire(2)` sure dolumu olayini simule eder; istek kuyruktan kalkar.
- `await haloTest.cursor(0, 300); await haloTest.cursor(320, 20)` paneli hover ile acar.
  Asistan > Ayarlar > Bilesenler ekraninda sahte bulunan/eksik durumlari gorulur.

Bu kontrol yerel WebView2, gercek HTTP/SMTP ve 120 saniyelik zamanlayici testinin
yerine gecmez. Kaynak Rust/Python testleri ayri calistirilir.

## Asistan is yasam dongusu

`/tests/ui/assistant.html` sayfasinda ayni cursor yardimcisi paneli acar.
Bir istek yazip gonder: giris devre disi, Gonder yerine Durdur gorunur.
Durdur'a bas: `haloTest.commands` ayni is kimligiyle assistant_cancel icermeli;
`await haloTest.confirm()` oncesi giris acilmamali, sonrasinda acilmali.
Is gunlugu running/stopping/cancelled gecislerini gostermeli.
Ikinci istekten sonra `await haloTest.answer()` ile uzun yanit ver; gunlukte
Yanıt hazır satirini acip sonuna kaydir. HTML ornegi calismadan metin kalmali.
Bu fixture yalniz IPC mock; disk kaliciligi Rust testleriyle sinanir.
