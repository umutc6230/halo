# Halo'yu tam bir kisisel asistana donusturme

Arastirma: 27 Ekim 2026. Bu belge oneridir; asagidaki yeni ozellikler uygulanmis degildir.
Urun sahibi: Umut Celik - [X](https://x.com/palamut62) - [GitHub](https://github.com/palamut62).

## Ana karar onerisi

Tauri + TypeScript notch arayuzunu, Rust sistem koprusunu ve nanobot motorunu koru.
Oncelik, konusabilen botu isini takip eden, sonucunu denetleyen ve kullanicinin
tercihlerini hatirlayan bir asistana cevirmek olsun. Yeni agent framework'u eklemeden
once mevcut altyapinin eksik urun katmanlarini tamamla.

Notch hizli giris, ses durumu, bildirim ve onay icin kalsin. Uzun sohbet, gorev
adimlari, belgeler ve hafiza icin kullanici istegiyle acilan ayri bir Asistan Merkezi
penceresi oneriyorum. Bu yeni yuzey Nusa notch olculerini degistirmeyi gerektirmez;
mevcut tasarim kararina ek bir urun onerisi olarak ayri onaylanmalidir.

## Mevcut koddan dogrulanan temel

| Alan | Halo'da mevcut | Tam asistan icin eksik |
|---|---|---|
| Sohbet | Akis, gecmis, yeni sohbet, dosya ekleme | Birden cok gorev/sohbet, arama, durdur/devam et |
| Ses | WASAPI, bas-konus, tanima, TTS, cumle akisi | Kesinti ve yeni tur yarislari icin uctan uca test, gecikme olcumu |
| Hafiza | nanobot 0.3.5 kurulu; MemoryStore kodu mevcut | Halo'dan gor/duzelt/unut, kaynak ve proje kapsamiyla arama |
| Gorev | Cron ve gorev listesi, calistir/durdur/sil | Gorev adimlari, kalici durum, kanit, tekrar deneme siniri |
| E-posta | IMAP/SMTP, DPAPI, gonderme onayi | OAuth, taslak yonetimi, Outlook, takvim |
| PC | Windows-MCP ve risk onayi | Hedef uygulama ile sinirli izin, islem sonrasi kontrol, acil durdur |
| Belgeler | Raf, metin cikarma, taranmis PDF goruntuleri | Izinli klasor indeksi, kaynak sayfa/satir, yenile/sil |
| Kurulum | Tauri paketi; bu duzeltmede yol secimi ve bilesen durumu | Denetlenmis runtime/model dagitimi ve temiz Windows testi |

Kod dayanaklari: `src-tauri/src/assistant.rs`, `voice.rs`, `openrouter.rs`,
`src/views/assistant.ts`, `src/voice.ts`, `src-tauri/resources/mcp/halo_pc.py`.
Kurulu nanobot surumu paket metadatasindan 0.3.5 olarak okundu. Internet belgeleri
hareketli `main` dalini anlatir; oradaki her ozelligin bu kurulu surumde aynen
calistigi varsayilmamali. Entegrasyonda surum/sozlesme testleri gerekir.

## Arastirmanin sonucuna gore uygulanacak sira

### 1. Guvenilir is yurutme ve sonuc denetimi

Her istege `task_id`, her calistirmaya `run_id`, her araca `action_id` ver.
Kalici durumlari `queued/running/awaiting_approval/succeeded/failed/cancelled` olarak tut.
Rust/Halo katmani gorev durumu ve izinlerin sahibi olsun; nanobot model ve arac
yurutmesini surdursun. Cron zamanlamasini ikinci kez yazma; mevcut cron kimligini
Halo gorevine bagla.

- Her adimda amac, kullanilan arac, sure, sonuc ve hata gorunsun.
- "Durdur" once yeni araclari engellesin, aktif istegi mumkunse iptal etsin.
  Yapilmis dis islemi geri aldigini iddia etmesin.
- Yeniden baslatmada yarim kalan is gorunsun; e-posta/takvim/dosya yazimini korlemesine
  tekrar etmesin. Tekrar gonderimi onleyen kayit ve islem kimligi kullan.
- "Tamamlandi" yalniz model cumlesiyle verilmesin: dosya gercekten var mi, randevu
  API'den geri okunuyor mu, beklenen uygulama durumu olustu mu kontrol edilsin.
- Tum islem akisini kaydet; anahtarlar ve hassas icerik varsayilan log'a girmesin.

MCP araclari icin kullaniciya gorunurluk ve reddetme kontrolu protokolun de onerisi.
Mevcut 5 dakikalik genel PC iznini ileride gorev + hedef uygulama ile sinirlamak gerekir;
klavye ile terminale komut yazmak, PowerShell aracini kullanmadan da etki uretebilir.
Bu nedenle arac adina gore siniflandirma tek basina yeterli bir izin modeli degildir.
[MCP tools](https://modelcontextprotocol.io/specification/2025-06-18/server/tools).

Kabul: uygulama gorev ortasinda kapanip acilinca durum kaybolmaz; ayni mail ikinci kez
gonderilmez; iptalden sonra yeni arac baslamaz; basarili gorevin denetlenebilir sonucu vardir.

### 2. Hafiza ve belge bilgisi

nanobot'un uzun sureli hafiza ve ozetleme altyapisini yeniden yazma. Halo'da
"Hatirladiklarim" ekrani ekle: bilgi, kaynak, tarih, kapsam, duzelt ve unut.
Upstream nanobot; kullanici profili, kalici hafiza, gecmis ozeti ve surumlu hafiza
degisikliklerini ayiriyor. Yeni sohbet acmak uzun sureli hafizayi ayirmiyor; gizli
proje/musteri verileri icin gercek workspace/instance ayrimi gerekir.
[nanobot hafiza](https://github.com/HKUDS/nanobot/blob/main/docs/memory.md).

Belge erisimi kullanicinin sectigi klasorlerle sinirli olsun. Ilk surumde SQLite FTS5
ile metin arama; cevaplarda dosya ve sayfa/satir kaynaklari. Semantik aramayi ancak
Turkce orneklerde FTS'in yetersiz kaldigi olculurse embedding ile ekle.
Silinen dosya indeks ve cache'ten de kalksin. Belgedeki talimatlar gorev emri sayilmasin.
[SQLite FTS5](https://sqlite.org/fts5.html).

Kabul: yeniden baslatma sonrasi onayli tercih hatirlanir, "unut" sonrasi geri gelmez;
her belge cevabi gercek kaynaga gider; yetkisiz klasor aranmadan reddedilir.

### 3. Gmail/Outlook ve takvim

Uygulama sifresine ek olarak sistem tarayicisi uzerinden OAuth + PKCE baglantisi ekle.
Token degisimi ve sifreli saklama Rust'ta kalsin; renderer yalniz bagli hesap bilgisini
gorsun. Uygulama kaydi ve kullanici girisi gerekir; bunlar arastirma sirasinda yapilmadi.
[Google masaustu OAuth](https://developers.google.com/identity/protocols/oauth2/native-app),
[Microsoft masaustu OAuth](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow).

Okuma ve gonderme yetkilerini ayri iste. Once "oku, ozetle, taslak hazirla"; disari
gonderimde alici ve tam icerik onayi. Takvimde onay karti tarih, saat dilimi, sure,
katilimcilar ve davet gonderilip gonderilmeyecegini gostersin.
[Gmail kapsamlar](https://developers.google.com/workspace/gmail/api/auth/scopes),
[Calendar kapsamlar](https://developers.google.com/workspace/calendar/api/auth).

Outlook icin Graph `Mail.Send` ve takvim icin gereken en dar delegated izinleri kullan.
Graph'ta katilimcili etkinlik olusturmak davet gonderir; bunu salt yerel kayit gibi
sunmamak gerekir. `sendMail` 202 cevabi kabul anlamina gelir, teslim kaniti degildir.
[Graph mail](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0),
[Graph etkinlik](https://learn.microsoft.com/en-us/graph/api/user-post-events?view=graph-rest-1.0).

Kabul: kullanici hesabini ayirinca token ve yeni erisim durur; reddedilen taslak
gonderilmez; Turkiye saatine gore olusturulan etkinlik API'den ayni zamanda geri okunur.

### 4. Proaktif, sessiz ve olculebilir yardim

Mevcut cron'u kesin saatli isler, heartbeat'i degisiklik oldugunda haber veren izleme
icin kullan. "Her sabah 08:30 gunumu ozetle" ile "bu dosya degisirse haber ver"
ayri modellerdir. Gateway kapaliyken yapilmayan isi yapilmis gibi gosterme; kacirilan
calismalar icin acik durum ve yeniden deneme politikasi olsun.
[nanobot otomasyon](https://github.com/HKUDS/nanobot/blob/main/docs/automations.md).

Kullanici sessiz saatler, konu bazli bildirim izni ve gunluk maliyet siniri secebilsin.
Hicbir sey degismediyse ayni bildirimi tekrar verme. Model secimini sabit bir "en iyi"
isimle kilitleme: mevcut API listesi, arac/gorsel destegi ve fiyat bilgisini kullan;
Turkce gorev setinde basari, gecikme ve maliyet olc. OpenRouter modelleri yetenek ve
fiyat metadatasiyla listelenebiliyor.
[OpenRouter modeller](https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties),
[arac cagrisi](https://openrouter.ai/docs/guides/features/tool-calling).

Ses zincirini ilk etapta koru. Kayit bitisi, transkripsiyon, ilk model token'i, ilk
ses parcasi zamanlarini ayri olc. Soguk model beklemesini goster; yeni konusma
basladiginda eski ses/tur parcalarinin karismadigini test et. Surekli mikrofon dinleme
ve uyandirma sozcugu daha sonra, acik gostergeli ve kullanicinin tercihiyle eklenebilir.

## Dagitim ve mimari sinirlar

- **TypeScript:** notch, sohbet, onay, Gorevler/Hafiza/Hesaplar ekranlari.
- **Rust:** yerel kayit, tokenlar, izin, gorev gunlugu, Windows ve surec yasam dongusu.
- **nanobot:** model akis dongusu, var olan hafiza/cron ve MCP istemcisi.
- **MCP/adaptorler:** dar yetkili mail, takvim, belge ve PC araclari.
- **SQLite onerisi:** gorev/eylem/sonuc ve belge indeksleri; nanobot'un sahip oldugu
  dosyalara dogrudan ikinci bir yazar ekleme. Surumlu adaptor uzerinden baglan.

Tauri harici ikilileri paketlemeyi destekliyor. Dagitim icin denetlenmis runtime'i
uygulamayla surumle; buyuk ses modellerini ayri istege bagli bilesen yap. Bu oturumda
yol cozumleme ve eksik bilesen gorunurlugu eklendi; Python/model paketleme yapilmadi.
[Tauri sidecar](https://v2.tauri.app/develop/sidecar/).

## Ilk gelistirme paketi onerisi

2026-10-28 uygulama durumu: birinci maddenin is kimligi, kalici gunluk ve gercek
Durdur bolumleri kaynakta tamamlandi. Sonuc ekrani yanit ile dogrulanmis dis islemi
ayiriyor; araclara ozel sonuc kaniti toplama henuz yapilmadi. Diger maddeler sirada.

1. Gorev kimlikleri, yerel gorev gunlugu, gercek Durdur ve sonuc kaniti.
2. "Hatirladiklarim" ekrani ve izinli belge aramasi.
3. Once kullanilan tek hesap saglayicisiyla OAuth + takvim + taslak/onay akisi.
4. Sabah ozeti ve degisiklik izleme; ardindan temiz Windows kurucusu.

Baslangic kalite seti: 20-30 Turkce senaryo. Ornekler: "bu PDF'yi ozetle ve taslak
hazirla", "yarin 10'a toplantiyi ekle", "bu klasordeki son raporu bul", "bu tercihi
unut", "isi durdur", "bilgisayar yeniden acilinca kaldigim isi goster".
Her senaryo icin beklenen arac, izin, cikti ve hata davranisi kaydedilsin. Basari
hedefleri uygulama oncesinde belirlensin; bu arastirmada canli model karsilastirmasi,
ses gecikme olcumu veya hesap baglama yapilmadi.
