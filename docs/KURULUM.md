# Halo asistan bilesenleri

Halo'nun notch arayuzu Tauri uygulamasindadir. Asistan, PC kontrolu ve seslendirme icin
ek calisma ortamlari gerekir. Mevcut NSIS paketi bunlari kendiliginden kurmaz.

## Bilesen durumunu gor

Asistan > Ayarlar > Bilesenler. "Bulundu" yalniz dosyalarin mevcut oldugunu gosterir;
baglanti, paket surumu, API anahtari veya modelin isinmis olmasi anlamina gelmez.

## Farkli klasordeki mevcut kurulumlari kullan

`%APPDATA%\halo\runtime.json` dosyasina mutlak yollar yazilabilir:

```json
{
  "nanobot_python": "D:\\HaloRuntime\\nanobot-venv\\Scripts\\python.exe",
  "windows_mcp": "D:\\HaloRuntime\\winmcp-venv\\Scripts\\windows-mcp.exe",
  "tts_dir": "D:\\HaloRuntime\\tts-studyo"
}
```

Yalniz degistirilecek alanlar yazilir. Bu dosyada sifre veya API anahtari bulunmaz.
Degisiklikten sonra Halo yeniden acilir. Bozuk JSON veya gecersiz acik yol sessizce
baska bir kurulumu baslatmaz; bilesen eksik olarak gorunur.

Oncelik sirasi:

1. `HALO_NANOBOT_PYTHON`, `HALO_WINDOWS_MCP`, `HALO_TTS_DIR` ortam degiskenleri.
2. `runtime.json` icindeki ilgili alan.
3. Halo.exe yanindaki `runtime/nanobot-venv`, `runtime/winmcp-venv`, `runtime/tts-studyo`.
4. `%LOCALAPPDATA%\halo` altindaki ayni klasorler.
5. Yalniz TTS icin eski `%USERPROFILE%\projects\tts-studyo` konumu.

nanobot icin `Scripts/python.exe`, Windows-MCP icin `Scripts/windows-mcp.exe` aranir.
TTS klasorunde hem `.venv/Scripts/python.exe` hem `app/main.py` bulunmalidir.
TTS modelleri ayrica hazir olmalidir; Halo mevcut cevrimdisi model kullanimini korur.
Sanal ortam klasorlerini farkli bilgisayara kopyalamak tek basina tasinabilir kurulum
garantisi vermez; Python ve paketlerin tasinabilirligi ayrica dogrulanmalidir.

## Temiz bilgisayara dagitim icin kalan is

- Denetlenmis nanobot/Windows-MCP surumleri, Python calisma ortami ve bagimliliklar
  hash kilitli manifest ile paketlenmeli; rastgele `latest` kurulmamali.
- TTS buyuk model dosyalari istege bagli ayri bilesen olmali; lisans ve disk alani
  kontrol edilmeli. Kaynak projeye veya gelistirici ortam degiskenlerine baglanmamali.
- Temiz Windows kullanicisinda kurulum, guncelleme, geri alma, kaldirma ve ilk ses
  testleri gecmeden "tek kurulumla hazir" olarak sunulmamali.

## Onay davranisi

Her e-posta cagrisinda tek alici kabul edilir; coklu alici reddedilir. Onay ekraninda
alici, konu, yanit kimligi ve tam govde gosterilir. PC islemlerinde tum parametreler
gosterilir. Panel kaydirilabilir; sesli cevap veya baska bir bildirim onayi gizlemez.
120 saniyede karar verilmezse islem reddedilir. 16 KiB HTTP onay govdesi sinirini
asan istekler de kesilerek onaylanmaz, reddedilir. Uzun islemler daha kucuk parcalara
bolunmelidir. PC tiklama/yazma oturum izninin mevcut 5 dakikalik kapsami korunur.

Urun sahibi: Umut Celik - [X](https://x.com/palamut62) - [GitHub](https://github.com/palamut62)
